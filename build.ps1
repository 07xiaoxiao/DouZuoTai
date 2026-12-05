param(
    [string] $WebView2Package,
    [string] $BackendOrigin = 'https://dycli.axiomcloud.cn'
)

$ErrorActionPreference = 'Stop'
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'VERSION') -Raw).Trim()
if ($version -notmatch '^\d{1,4}\.\d{1,4}\.\d{1,4}$') { throw 'VERSION must contain a three-part version number.' }
$backendUri = $null
if (-not [Uri]::TryCreate($BackendOrigin, [UriKind]::Absolute, [ref]$backendUri) -or
    $backendUri.Scheme -ne 'https' -or $backendUri.AbsolutePath -ne '/' -or $backendUri.UserInfo -or $backendUri.Query -or $backendUri.Fragment) {
    throw 'BackendOrigin must be an HTTPS origin without a path, query, or credentials.'
}
$origin = $backendUri.GetLeftPart([UriPartial]::Authority)
if ($origin -notmatch '^https://[A-Za-z0-9.\-\[\]:]+$') { throw 'Use an ASCII or Punycode hostname.' }

$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw 'The Windows .NET Framework C# compiler is required.' }
$sdkVersion = '1.0.2903.40'
$sdkName = "microsoft.web.webview2.$sdkVersion.nupkg"
$sdkHash = 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'
if (-not $WebView2Package) {
    $cache = Join-Path $PSScriptRoot '.cache'
    New-Item -ItemType Directory -Force -Path $cache | Out-Null
    $WebView2Package = Join-Path $cache $sdkName
    if (-not (Test-Path -LiteralPath $WebView2Package)) {
        $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/$sdkName"
        $download = Join-Path $cache ([Guid]::NewGuid().ToString('N') + '.download')
        try {
            Invoke-WebRequest -Uri $url -UseBasicParsing -OutFile $download
            if ((Get-FileHash -LiteralPath $download).Hash -ne $sdkHash) { throw 'WebView2 package hash mismatch.' }
            Move-Item -LiteralPath $download -Destination $WebView2Package
        } finally {
            if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
        }
    }
}
if ((Get-FileHash -LiteralPath $WebView2Package).Hash -ne $sdkHash) { throw 'WebView2 package hash mismatch.' }

$release = 'DouZuoTai-Windows-x64-v' + $version.Replace('.', '-')
$output = Join-Path $PSScriptRoot 'artifacts'
$package = Join-Path $output $release
if (Test-Path -LiteralPath $package) { throw "Build output already exists: $package" }
New-Item -ItemType Directory -Force -Path $package | Out-Null
$source = Join-Path $PSScriptRoot 'src'
$scratch = Join-Path $output ('compile-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $WebView2Package).Path)
try {
    $files = @{
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'WebView2-LICENSE.txt'
    }
    foreach ($pair in $files.GetEnumerator()) {
        $entry = $archive.GetEntry($pair.Key)
        if ($null -eq $entry) { throw "SDK file missing: $($pair.Key)" }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $package $pair.Value))
    }
} finally { $archive.Dispose() }

try {
    $versionSource = Join-Path $scratch 'AssemblyVersion.cs'
    Set-Content -LiteralPath $versionSource -Encoding Ascii -Value ('[assembly: System.Reflection.AssemblyFileVersion("' + $version + '.0")]')
    Add-Content -LiteralPath $versionSource -Encoding Ascii -Value ('namespace DouyinClient { internal static class DesktopBuild { public const string Origin = "' + $origin + '"; } }')
    $installer = Join-Path $scratch 'Update.exe'
    $updateFiles = Join-Path $source 'DesktopUpdateFiles.cs'
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$installer" /reference:System.Windows.Forms.dll $updateFiles (Join-Path $source 'DesktopUpdateInstaller.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Updater compilation failed.' }
    $compilerArgs = @(
        '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/define:ONLINE_DESKTOP'
        ('/out:' + (Join-Path $package 'DouZuoTai.exe'))
        ('/win32icon:' + (Join-Path $PSScriptRoot 'assets\douzuotai.ico'))
        '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', '/reference:System.Net.Http.dll'
        '/reference:System.Security.dll', '/reference:System.Web.Extensions.dll', '/reference:System.IO.Compression.dll'
        ('/reference:' + (Join-Path $package 'Microsoft.Web.WebView2.Core.dll'))
        ('/reference:' + (Join-Path $package 'Microsoft.Web.WebView2.WinForms.dll'))
        ('/resource:' + (Join-Path $PSScriptRoot 'shared\douyin-operations.json') + ',DouyinOperations')
        ('/resource:' + $installer + ',DesktopUpdateInstaller')
        $versionSource
    )
    $compilerArgs += Get-ChildItem -LiteralPath $source -File -Filter '*.cs' |
        Where-Object Name -ne 'DesktopUpdateInstaller.cs' | ForEach-Object FullName
    & $compiler @compilerArgs
    if ($LASTEXITCODE -ne 0) { throw 'Client compilation failed.' }
} finally {
    Get-ChildItem -LiteralPath $scratch -File | ForEach-Object { Remove-Item -LiteralPath $_.FullName }
    [IO.Directory]::Delete($scratch)
}

foreach ($name in 'LICENSE','THIRD_PARTY_NOTICES.md') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $package
}
$zip = Join-Path $output ("DouZuoTai-Windows-x64-v$version.zip")
& tar.exe -a -cf $zip -C $output $release
if ($LASTEXITCODE -ne 0) { throw 'ZIP creation failed.' }
@{ version = $version; sha256 = (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant(); bytes = (Get-Item -LiteralPath $zip).Length } |
    ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $output 'desktop-release.json') -Encoding Ascii
Get-Item -LiteralPath $zip
