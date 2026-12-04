using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace DouyinClient
{
    internal static class DesktopUpdater
    {
        private const int MaxDownload = 16 * 1024 * 1024;
        private static readonly HttpClient Http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) {
            Timeout = TimeSpan.FromSeconds(75), MaxResponseContentBufferSize = MaxDownload
        };
        public static readonly string VersionLabel = InstalledVersion().ToString(3);

        private static Version InstalledVersion()
        {
            return Version.Parse(FileVersionInfo.GetVersionInfo(System.Windows.Forms.Application.ExecutablePath).FileVersion);
        }

        public static async Task<string> Prepare()
        {
            string origin = DesktopRuntime.Origin;
            var manifest = Json.Parse(await Http.GetStringAsync(origin + "/downloads/desktop-release.json"));
            string label = Json.Text(manifest, "version") ?? "";
            string sha256 = Json.Text(manifest, "sha256") ?? "";
            int bytes = Json.Number(manifest, "bytes", 0);
            Version target;
            if (!Regex.IsMatch(label, @"\A[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}\z") ||
                !Version.TryParse(label, out target) || !Regex.IsMatch(sha256, @"\A[a-fA-F0-9]{64}\z") ||
                bytes <= 0 || bytes > MaxDownload) throw new InvalidOperationException("无法验证更新清单。");
            if (target <= Version.Parse(VersionLabel)) throw new InvalidOperationException("当前已是最新版本。");

            string filename = "DouZuoTai-Windows-x64-v" + label + ".zip";
            byte[] archive = await Http.GetByteArrayAsync(origin + "/downloads/" + filename);
            using (var sha = SHA256.Create())
            {
                string digest = BitConverter.ToString(sha.ComputeHash(archive)).Replace("-", "");
                if (bytes != archive.Length || !String.Equals(digest, sha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("更新文件校验失败，请稍后重试。");
            }

            string root = Path.GetDirectoryName(System.Windows.Forms.Application.ExecutablePath);
            string stage = Path.Combine(root, DesktopUpdateFiles.StagePrefix + Guid.NewGuid().ToString("N"));
            string payload = Path.Combine(stage, "payload");
            Directory.CreateDirectory(payload);
            try
            {
                using (var zip = new ZipArchive(new MemoryStream(archive), ZipArchiveMode.Read))
                {
                    string prefix = "DouZuoTai-Windows-x64-v" + label.Replace('.', '-') + "/";
                    foreach (string name in DesktopUpdateFiles.Names)
                    {
                        var entry = zip.GetEntry(prefix + name);
                        if (entry == null || entry.Length <= 0 || entry.Length > MaxDownload)
                            throw new InvalidOperationException("更新文件不完整。");
                        using (Stream input = entry.Open())
                        using (Stream file = File.Open(Path.Combine(payload, name), FileMode.CreateNew)) input.CopyTo(file);
                    }
                }
                string extractedVersion = FileVersionInfo.GetVersionInfo(Path.Combine(payload, DesktopUpdateFiles.Executable)).FileVersion;
                if (extractedVersion != label + ".0") throw new InvalidOperationException("更新程序版本与清单不一致。");
                using (Stream installer = typeof(DesktopUpdater).Assembly.GetManifestResourceStream("DesktopUpdateInstaller"))
                using (Stream output = File.Open(Path.Combine(stage, "Update.exe"), FileMode.CreateNew)) installer.CopyTo(output);
                return stage;
            }
            catch { Discard(stage); throw; }
        }

        public static void StartInstaller(string stage)
        {
            using (Process current = Process.GetCurrentProcess())
            using (Process installer = Process.Start(new ProcessStartInfo(Path.Combine(stage, "Update.exe"),
                current.Id.ToString(CultureInfo.InvariantCulture) + " " + current.StartTime.ToUniversalTime().Ticks.ToString(CultureInfo.InvariantCulture)) {
                    WorkingDirectory = stage, UseShellExecute = false, CreateNoWindow = true
                }))
                if (installer == null) throw new IOException("The update installer did not start.");
        }

        public static void Discard(string stage)
        {
            if (stage == null) return;
            try
            {
                foreach (string name in DesktopUpdateFiles.Names) File.Delete(Path.Combine(stage, "payload", name));
                File.Delete(Path.Combine(stage, "Update.exe"));
                File.Delete(Path.Combine(stage, "finished"));
                if (Directory.Exists(Path.Combine(stage, "payload"))) Directory.Delete(Path.Combine(stage, "payload"));
                Directory.Delete(stage);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        public static void CleanFinishedUpdates()
        {
            string root = Path.GetDirectoryName(System.Windows.Forms.Application.ExecutablePath);
            try
            {
                foreach (string stage in Directory.GetDirectories(root, DesktopUpdateFiles.StagePrefix + "*"))
                    if ((File.GetAttributes(stage) & FileAttributes.ReparsePoint) == 0 && File.Exists(Path.Combine(stage, "finished")))
                        Discard(stage);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
