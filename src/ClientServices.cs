using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace DouyinClient
{
    internal static class Json
    {
        public static Dictionary<string, object> Parse(string value)
        {
            return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(value);
        }

        public static string Write(object value) { return new JavaScriptSerializer().Serialize(value); }

        public static Dictionary<string, object> Child(Dictionary<string, object> value, string name)
        {
            object item;
            return value != null && value.TryGetValue(name, out item) ? item as Dictionary<string, object> : null;
        }

        public static string Text(Dictionary<string, object> value, string name)
        {
            object item;
            return value != null && value.TryGetValue(name, out item) ? item as string : null;
        }

        public static bool Flag(Dictionary<string, object> value, string name)
        {
            object item;
            return value != null && value.TryGetValue(name, out item) && true.Equals(item);
        }

        public static int Number(Dictionary<string, object> value, string name, int fallback)
        {
            object item;
            return value != null && value.TryGetValue(name, out item) && item is int ? (int)item : fallback;
        }

        public static long? Integer(Dictionary<string, object> value, params string[] names)
        {
            foreach (string name in names)
            {
                object item;
                long number;
                if (value == null || !value.TryGetValue(name, out item) || item == null) continue;
                if (item is int) return (int)item;
                if (item is long) return (long)item;
                if (item is string && Int64.TryParse((string)item, out number)) return number;
            }
            return null;
        }
    }

    internal sealed class ClientState
    {
        private static readonly string Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DouyinCliClient");
        private static string StatePath(bool cloudDesktop, string profile)
        {
            if (profile != null && !Regex.IsMatch(profile, @"\A[a-f0-9]{64}\z")) throw new ArgumentException("Invalid device profile.");
            return Path.Combine(Folder, !cloudDesktop ? "connection.dat" : profile == null ? "desktop-cloud.dat" : "desktop-cloud-" + profile + ".dat");
        }
        public string Server { get; set; }
        public string Token { get; set; }
        public int HeartbeatSeconds { get; set; }
        public string AuthorizedAccount { get; set; }
        public string DeviceId { get; set; }
        public List<LocalAuthorization> Authorizations { get; set; }

        public static ClientState Load(bool cloudDesktop = false, string profile = null)
        {
            string filePath = StatePath(cloudDesktop, profile);
            if (!File.Exists(filePath)) return null;
            byte[] bytes = ProtectedData.Unprotect(File.ReadAllBytes(filePath), null, DataProtectionScope.CurrentUser);
            return new JavaScriptSerializer().Deserialize<ClientState>(Encoding.UTF8.GetString(bytes));
        }

        public void Save(bool cloudDesktop = false, string profile = null)
        {
            string filePath = StatePath(cloudDesktop, profile);
            Directory.CreateDirectory(Folder);
            string staged = Path.Combine(Folder, Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                byte[] bytes = ProtectedData.Protect(Encoding.UTF8.GetBytes(Json.Write(this)), null, DataProtectionScope.CurrentUser);
                File.WriteAllBytes(staged, bytes);
                if (File.Exists(filePath)) File.Replace(staged, filePath, null);
                else File.Move(staged, filePath);
            }
            finally { if (File.Exists(staged)) File.Delete(staged); }
        }

        public static void Clear(bool cloudDesktop = false, string profile = null) { File.Delete(StatePath(cloudDesktop, profile)); }
    }

    internal sealed class LocalAuthorization
    {
        public string AccountId { get; set; }
        public string Slot { get; set; }
        public string Nickname { get; set; }
    }

    internal sealed class BackendFailure : Exception
    {
        public readonly HttpStatusCode Status;
        public BackendFailure(HttpStatusCode status, string message) : base(message) { Status = status; }
    }

    internal static class Backend
    {
        public const string DefaultServer = "http://127.0.0.1:5184";
        private static readonly HttpClient Remote = MakeClient(true);
        private static readonly HttpClient Local = MakeClient(false);

        private static HttpClient MakeClient(bool proxy)
        {
            return new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = proxy, UseCookies = false })
              { Timeout = TimeSpan.FromSeconds(12) };
        }

        public static Uri Origin(string input)
        {
            Uri uri;
            if (!Uri.TryCreate(input.Trim(), UriKind.Absolute, out uri) || uri.UserInfo.Length > 0 || uri.Query.Length > 0 ||
                uri.Fragment.Length > 0 || uri.AbsolutePath != "/" ||
                (uri.Scheme != Uri.UriSchemeHttps && !(uri.IsLoopback && uri.Scheme == Uri.UriSchemeHttp)))
                throw new InvalidOperationException("请输入后台根地址。非本机后台需要 HTTPS。");
            return uri;
        }

        public static async Task<ClientState> Enroll(string server, string code)
        {
            if (!Regex.IsMatch(code, "^[A-Za-z0-9_-]{43}$")) throw new InvalidOperationException("请输入后台生成的一次性绑定码。");
            Uri origin = Origin(server);
            Dictionary<string, object> result = await Post(origin, "enroll", new { code = code, name = Environment.MachineName, platform = "Windows" }, null);
            string token = Json.Text(result, "token");
            if (String.IsNullOrEmpty(token) || !Regex.IsMatch(token, "^[A-Za-z0-9_-]{43}$"))
                throw new InvalidOperationException("后台没有返回有效的设备凭证。");
            return new ClientState { Server = origin.GetLeftPart(UriPartial.Authority), Token = token, DeviceId = Json.Text(result, "id"),
                HeartbeatSeconds = Math.Max(15, Math.Min(60, Json.Number(result, "heartbeatSeconds", 30))) };
        }

        private static object AccountData(DeviceSnapshot snapshot)
        {
            return snapshot.AccountId == null ? null : new { id = snapshot.AccountId,
                nickname = snapshot.Nickname ?? "抖音账号", authorization = snapshot.Authorization };
        }

        public static Task<Dictionary<string, object>> Heartbeat(ClientState state, DeviceSnapshot snapshot, bool authorizedByScan = false,
            IEnumerable<DeviceSnapshot> accounts = null)
        {
            return Post(Origin(state.Server), "heartbeat", new { cliStatus = snapshot.CliStatus, cliVersion = snapshot.Version,
                account = AccountData(snapshot), worksSupport = true, worksProtocol = 4, authorizedByScan = authorizedByScan,
                multiAccount = accounts != null, accounts = accounts == null ? null : accounts.Select(AccountData).Where(value => value != null).ToArray() }, state.Token);
        }

        public static Task<Dictionary<string, object>> BindingState(ClientState state)
        {
            return Post(Origin(state.Server), "binding-state", new { }, state.Token);
        }

        public static async Task<Dictionary<string, object>> ClaimWorks(ClientState state, bool multiAccount = false)
        {
            var response = await Post(Origin(state.Server), "work-jobs/claim", new { featuresProtocol = 2, multiAccount = multiAccount }, state.Token);
            return Json.Child(response, "job");
        }

        public static Task ConfirmJob(ClientState state, string id)
        {
            return Post(Origin(state.Server), "work-jobs/ready", new { id = id }, state.Token);
        }

        public static Task CompleteWorks(ClientState state, string id, object result, string error, string logId = null, bool feature = false)
        {
            var payload = new Dictionary<string, object> { { "id", id } };
            if (error != null) { payload["error"] = error; payload["logId"] = logId; }
            else payload[feature ? "rows" : "works"] = result;
            return Post(Origin(state.Server), "work-jobs/complete", payload, state.Token);
        }

        private static async Task<Dictionary<string, object>> Post(Uri origin, string path, object payload, string token)
        {
            using (var request = new HttpRequestMessage(HttpMethod.Post, new Uri(origin, "/api/local-admin/douyin/" + path)))
            {
                request.Content = new StringContent(Json.Write(payload), Encoding.UTF8, "application/json");
                if (token != null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                using (HttpResponseMessage response = await (origin.IsLoopback ? Local : Remote).SendAsync(request))
                {
                    Dictionary<string, object> data;
                    try { data = Json.Parse(await response.Content.ReadAsStringAsync()); }
                    catch (ArgumentException) { data = null; }
                    catch (InvalidOperationException) { data = null; }
                    if (!response.IsSuccessStatusCode) throw new BackendFailure(response.StatusCode,
                        Json.Text(data, "error") ?? "无法连接设备管理接口，请检查后台地址。");
                    if (data == null) throw new InvalidOperationException("后台没有返回设备管理数据。");
                    return data;
                }
            }
        }
    }

    internal sealed class DeviceSnapshot
    {
        public string CliStatus = "unknown";
        public string Version;
        public string AccountId;
        public string Nickname;
        public string Authorization = "unknown";
        public bool LoggedIn;
        public bool NotSignedIn;
    }

    internal sealed class DouyinWork
    {
        public string id { get; set; }
        public string title { get; set; }
        public long? publishedAt { get; set; }
        public long? likes { get; set; }
        public long? comments { get; set; }
        public long? shares { get; set; }
        public string url { get; set; }
    }

    internal sealed class CliFailure : InvalidOperationException
    {
        public readonly string Code;
        public readonly string LogId;
        public CliFailure(string code, string logId = null) : base("抖音 CLI 没有完成操作，请重试。") { Code = code; LogId = logId; }
    }

    internal static class OfficialCli
    {
        private const string Release = "https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/";
        private const string VersionApi = "https://open.douyin.com/api/douyin/v1/cli/version/";
        private const string ExeName = "douyin-open-cli.exe";
        private static readonly string Destination = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "douyin-open-cli", "bin", ExeName);
        private static readonly HttpClient Downloads = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) { Timeout = TimeSpan.FromMinutes(2) };
        private static readonly Regex VersionFormat = new Regex(@"\A[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.+-]+)?\z");
        private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, DeviceSnapshot> CachedProfiles =
            new System.Collections.Concurrent.ConcurrentDictionary<string, DeviceSnapshot>();

        public static string Find()
        {
            if (File.Exists(Destination)) return Destination;
            foreach (string directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
            {
                string cleaned = directory.Trim().Trim('"');
                if (!Path.IsPathRooted(cleaned)) continue;
                string candidate = Path.Combine(cleaned, ExeName);
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        public static async Task Install()
        {
            string version = Json.Text(Json.Child(Json.Parse(await Downloads.GetStringAsync(VersionApi)), "data"), "latest_version");
            if (version == null || !VersionFormat.IsMatch(version)) throw new InvalidOperationException("无法确认抖音官方 CLI 版本。");
            string name = "douyin-open-cli-" + version + "-windows-" + Architecture() + ".zip";
            string manifest = await Downloads.GetStringAsync(Release + "SHA256SUMS-" + version);
            Match match = Regex.Match(manifest, @"(?m)^([a-fA-F0-9]{64})[ \t]+\*?" + Regex.Escape(name) + @"[ \t]*\r?$");
            if (!match.Success) throw new InvalidOperationException("官方 Windows 安装包缺少校验值。");
            byte[] bytes = await Downloads.GetByteArrayAsync(Release + name);
            using (var sha = SHA256.Create())
            {
                string digest = BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "");
                if (!String.Equals(digest, match.Groups[1].Value, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("官方安装包校验失败，请重试。");
            }
            string folder = Path.GetDirectoryName(Destination);
            Directory.CreateDirectory(folder);
            string staged = Path.Combine(folder, "douyin-open-cli-" + Guid.NewGuid().ToString("N") + ".exe");
            try
            {
                using (var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read))
                {
                    ZipArchiveEntry entry = archive.Entries.Single(e => e.FullName == ExeName);
                    using (Stream source = entry.Open())
                    using (Stream output = File.Open(staged, FileMode.CreateNew)) await source.CopyToAsync(output);
                }
                if (await ReadVersion(staged) != version) throw new InvalidOperationException("已下载的 CLI 版本与发布清单不符。");
                if (File.Exists(Destination)) File.Replace(staged, Destination, null);
                else File.Move(staged, Destination);
            }
            finally { if (File.Exists(staged)) File.Delete(staged); }
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool IsWow64Process2(IntPtr process, out ushort processMachine, out ushort nativeMachine);

        private static string Architecture()
        {
            try
            {
                ushort managed, native;
                using (var process = Process.GetCurrentProcess())
                    if (IsWow64Process2(process.Handle, out managed, out native))
                    {
                        if (native == 0xAA64) return "arm64";
                        if (native == 0x8664) return "amd64";
                        throw new PlatformNotSupportedException("官方抖音 CLI 需要 Windows x64 或 ARM64。");
                    }
            }
            catch (EntryPointNotFoundException) { }
            if (Environment.Is64BitOperatingSystem) return "amd64";
            throw new PlatformNotSupportedException("官方抖音 CLI 需要 Windows x64 或 ARM64。");
        }

        private static async Task<string> ReadVersion(string binary)
        {
            var run = await Run(binary, "--version");
            string version = run.Output.Trim().Split(' ').Last();
            return run.Code == 0 && VersionFormat.IsMatch(version) ? version : null;
        }

        public static async Task<DeviceSnapshot> ReadHealth()
        {
            var result = new DeviceSnapshot();
            string binary = Find();
            if (binary == null) return result;
            try { result.Version = await ReadVersion(binary); }
            catch (Exception) { }
            result.CliStatus = result.Version == null ? "failed" : "ready";
            return result;
        }

        public static async Task<DeviceSnapshot> ReadStatus(string authDirectory = null, DeviceSnapshot health = null)
        {
            health = health ?? await ReadHealth();
            var result = new DeviceSnapshot { Version = health.Version, CliStatus = health.CliStatus };
            string binary = Find();
            if (binary == null || result.CliStatus != "ready") return result;
            DeviceSnapshot cached;
            string cacheKey = authDirectory ?? "";
            CachedProfiles.TryGetValue(cacheKey, out cached);
            string cachedId = cached == null ? null : cached.AccountId;
            string cachedNickname = cached == null ? null : cached.Nickname;
            try
            {
                Dictionary<string, object> status = await Command(binary, "auth status --output json", authDirectory: authDirectory);
                result.LoggedIn = Json.Flag(status, "logged_in");
                string credential = Json.Text(status, "credential_status");
                bool tokenExpired = Json.Flag(status, "token_expired") || credential == "expired" || credential == "token_expired";
                result.NotSignedIn = credential == "missing" || credential == "token_missing";
                string id = Json.Text(status, "open_id");
                if (result.LoggedIn && !tokenExpired) result.Authorization = "authorized";
                if ((result.LoggedIn || tokenExpired) && (tokenExpired || id == null || id != cachedId || cachedNickname == null))
                {
                    try
                    {
                        var profile = await Command(binary, "user profile --output json", authDirectory: authDirectory);
                        profile = Json.Child(profile, "data") ?? profile;
                        var details = Json.Child(profile, "UserInfo") ?? Json.Child(profile, "user_info") ?? Json.Child(profile, "user") ?? profile;
                        id = id ?? Json.Text(details, "OpenId") ?? Json.Text(details, "OpenID") ?? Json.Text(details, "open_id");
                        if (id != null && id != cachedId) cachedNickname = null;
                        cachedNickname = Short(Json.Text(details, "Nickname") ?? Json.Text(details, "nickname"), 100) ?? cachedNickname;
                        cachedId = id;
                        result.LoggedIn = true;
                        result.Authorization = "authorized";
                    }
                    catch (CliFailure error)
                    {
                        if (error.Code == "AUTH_REQUIRED") { result.Authorization = "expired"; result.LoggedIn = false; }
                        else if (tokenExpired) result.LoggedIn = false;
                    }
                    catch (Exception) { if (tokenExpired) result.LoggedIn = false; }
                }
                else if (result.NotSignedIn) { cachedId = null; cachedNickname = null; }
                result.AccountId = Short(id, 128);
                result.Nickname = id == cachedId ? cachedNickname : null;
                if (result.AccountId != null)
                    CachedProfiles[cacheKey] = new DeviceSnapshot { AccountId = result.AccountId, Nickname = result.Nickname };
                else if (result.NotSignedIn) CachedProfiles.TryRemove(cacheKey, out cached);
            }
            catch (Exception) { result.AccountId = Short(cachedId, 128); result.Nickname = cachedNickname; }
            return result;
        }

        private static string Short(string value, int max)
        {
            if (String.IsNullOrWhiteSpace(value)) return null;
            return value.Trim().Length <= max ? value.Trim() : null;
        }

        public static Task<IReadOnlyList<DouyinWork>> ReadWorks(string accountId, string authDirectory = null)
        {
            string binary = Find();
            if (binary == null) throw new CliFailure("WORKS_CLI");
            return ReadWorksFrom(binary, accountId, authDirectory);
        }

        internal static async Task<IReadOnlyList<DouyinWork>> ReadWorksFrom(string binary, string accountId, string authDirectory = null)
        {
            await CheckAccount(binary, accountId, authDirectory);
            var result = await Command(binary, "video list --count 20 --output json", authDirectory: authDirectory);
            await CheckAccount(binary, accountId, authDirectory);
            return ParseWorks(result);
        }

        internal static async Task CheckAccount(string binary, string accountId, string authDirectory = null)
        {
            var current = await Command(binary, "auth status --output json", authDirectory: authDirectory);
            string id = Json.Text(current, "open_id");
            if (String.IsNullOrEmpty(id)) throw new CliFailure("AUTH_REQUIRED");
            if (id != accountId) throw new CliFailure("WORKS_ACCOUNT");
        }

        internal static IReadOnlyList<DouyinWork> ParseWorks(Dictionary<string, object> result)
        {
            object raw = null;
            if (result == null || (!result.TryGetValue("AwemeList", out raw) && !result.TryGetValue("aweme_list", out raw)))
                throw new CliFailure("WORKS_RESPONSE");
            if (raw == null) return new List<DouyinWork>();
            var list = raw as IList;
            if (list == null) throw new CliFailure("WORKS_RESPONSE");
            var works = new List<DouyinWork>();
            var seen = new HashSet<string>();
            foreach (object value in list)
            {
                var item = value as Dictionary<string, object>;
                var info = Json.Child(item, "ItemInfo") ?? Json.Child(item, "item_info") ?? item;
                var basic = Json.Child(info, "BaseInfo") ?? Json.Child(info, "base_info") ?? info;
                var statistics = Json.Child(info, "StatisticsInfo") ?? Json.Child(info, "statistics_info");
                var share = Json.Child(info, "ShareInfo") ?? Json.Child(info, "share_info");
                string id = Json.Text(basic, "Id") ?? Json.Text(basic, "aweme_id") ?? Json.Text(basic, "item_id") ??
                    Json.Integer(basic, "Id", "aweme_id", "item_id").ToString();
                id = Short(id, 128);
                if (id == null || !seen.Add(id)) continue;
                string title = (Json.Text(basic, "ItemTitle") ?? Json.Text(basic, "item_title") ?? "").Trim();
                if (String.IsNullOrEmpty(title)) title = (Json.Text(basic, "Desc") ?? Json.Text(basic, "desc") ?? "").Trim();
                if (title.Length > 220) title = title.Substring(0, 220);
                long? time = Json.Integer(basic, "CreateTime", "create_time");
                works.Add(new DouyinWork { id = id, title = title.Length == 0 ? "无标题作品" : title,
                    publishedAt = time > 0 && time < 253402300800 ? time * 1000 : null,
                    likes = Json.Integer(statistics, "DiggCountI64", "DiggCount", "digg_count"),
                    comments = Json.Integer(statistics, "CommentCountI64", "CommentCount", "comment_count"),
                    shares = Json.Integer(statistics, "ShareCountI64", "ShareCount", "share_count"),
                    url = Short(Json.Text(share, "ShareUrl") ?? Json.Text(share, "share_url"), 1000) });
                if (works.Count == 20) break;
            }
            if (list.Count > 0 && works.Count == 0) throw new CliFailure("WORKS_RESPONSE");
            return works;
        }

        public static async Task<Dictionary<string, object>> Command(string binary, string arguments, int timeout = 15000, string authDirectory = null)
        {
            var run = await Run(binary, arguments, timeout, authDirectory);
            var payload = Json.Parse(run.Output);
            if (!Json.Flag(payload, "ok") || run.Code != 0)
            {
                var error = Json.Child(payload, "error");
                string code = Json.Text(error, "code");
                if (code == "AUTH_PENDING" || code == "QR_EXPIRED")
                    return new Dictionary<string, object> { { "status", code == "AUTH_PENDING" ? "pending" : "expired" } };
                var response = Json.Child(payload, "data");
                string logId = Json.Text(error, "log_id") ?? Json.Text(response, "log_id");
                throw new CliFailure(code == "API_ERROR" ? "WORKS_API" : code, logId);
            }
            var data = Json.Child(payload, "data");
            // CLI may wrap the OpenAPI result in its own command response.
            var nested = Json.Child(data, "result");
            if (Json.Integer(nested, "err_no").HasValue) data = nested;
            long? errorNumber = Json.Integer(data, "err_no");
            if (!errorNumber.HasValue) return data;
            if (errorNumber.Value != 0) throw new CliFailure("WORKS_API", Json.Text(data, "log_id"));
            return Json.Child(data, "data") ?? data;
        }

        private sealed class CommandResult { public int Code; public string Output; }

        private static async Task<CommandResult> Run(string binary, string arguments, int timeout = 15000, string authDirectory = null)
        {
            var start = new ProcessStartInfo(binary, arguments) { UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8,
                RedirectStandardError = true, StandardErrorEncoding = Encoding.UTF8 };
            if (authDirectory != null) start.EnvironmentVariables["DOUYIN_OPEN_CLI_AUTH_DIR"] = authDirectory;
            using (var process = new Process { StartInfo = start, EnableRaisingEvents = true })
            {
                var exited = new TaskCompletionSource<bool>();
                process.Exited += delegate { exited.TrySetResult(true); };
                if (!process.Start()) throw new InvalidOperationException("无法启动抖音 CLI。");
                Task<string> output = process.StandardOutput.ReadToEndAsync();
                Task<string> errors = process.StandardError.ReadToEndAsync();
                Task finished = Task.WhenAll(exited.Task, output, errors);
                if (await Task.WhenAny(finished, Task.Delay(timeout)) != finished)
                {
                    try { if (!process.HasExited) process.Kill(); }
                    catch (InvalidOperationException) { }
                    throw new TimeoutException("抖音 CLI 响应超时。");
                }
                await finished;
                return new CommandResult { Code = process.ExitCode, Output = await output };
            }
        }
    }
}
