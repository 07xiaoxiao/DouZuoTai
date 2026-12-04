using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace DouyinClient
{
    internal sealed class DesktopAccount
    {
        public string Profile;
        public bool Administrator;
    }

    internal sealed class DesktopRuntime : IDisposable
    {
        public const string Origin = "https://dycli.axiomcloud.cn";
        public readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DouyinCliDesktop");
        private string OwnerSetupPath { get { return Path.Combine(Home, "owner-setup.dat"); } }
        private static readonly HttpClient SessionHttp = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
            { Timeout = TimeSpan.FromSeconds(12) };

        public string ReadOwnerSetup()
        {
            try
            {
                if (!File.Exists(OwnerSetupPath)) return null;
                var bytes = ProtectedData.Unprotect(File.ReadAllBytes(OwnerSetupPath), null, DataProtectionScope.CurrentUser);
                var token = Encoding.ASCII.GetString(bytes);
                return Regex.IsMatch(token, @"\A[a-f0-9]{64}\z") ? token : null;
            }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
            catch (CryptographicException) { return null; }
        }

        public void ClearOwnerSetup()
        {
            try { File.Delete(OwnerSetupPath); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        public Task<ClientState> Start()
        {
            return Task.FromResult<ClientState>(null);
        }

        public async Task<DesktopAccount> ReadAccount(string token)
        {
            if (!Regex.IsMatch(token ?? "", @"\A[a-f0-9]{64}\z")) return null;
            using (var request = new HttpRequestMessage(HttpMethod.Get, Origin + "/api/local-admin/session"))
            {
                request.Headers.TryAddWithoutValidation("Cookie", "framedock_local_session=" + token);
                using (var response = await SessionHttp.SendAsync(request))
                {
                    if (response.StatusCode == HttpStatusCode.Unauthorized) return null;
                    response.EnsureSuccessStatusCode();
                    System.Collections.Generic.IEnumerable<string> profile, role;
                    if (!response.Headers.TryGetValues("X-DouZuoTai-Device-Profile", out profile) ||
                        !Regex.IsMatch(profile.FirstOrDefault() ?? "", @"\A[a-f0-9]{64}\z")) return null;
                    return new DesktopAccount {
                        Profile = profile.First(),
                        Administrator = response.Headers.TryGetValues("X-FrameDock-Role", out role) && role.FirstOrDefault() == "admin"
                    };
                }
            }
        }

        private static ClientState ReadBinding(string profile)
        {
            ClientState state = null;
            try { state = ClientState.Load(true, profile); }
            catch (CryptographicException) { }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }

            if (state != null && (state.Server != Origin || !Regex.IsMatch(state.Token ?? "", "^[A-Za-z0-9_-]{43}$")))
                state = null;
            return state;
        }

        public async Task<ClientState> ReadAccountBinding(DesktopAccount account)
        {
            if (account == null) return null;
            ClientState bound = ReadBinding(account.Profile);
            if (bound != null || !account.Administrator) return bound;
            ClientState legacy = ReadBinding(null);
            if (legacy == null) return null;
            try
            {
                var info = await Backend.BindingState(legacy);
                if (!Json.Flag(info, "administratorDevice")) return null;
                legacy.DeviceId = Json.Text(info, "id");
                legacy.AuthorizedAccount = Json.Text(info, "accountId");
                legacy.Save(true, account.Profile);
                ClientState.Clear(true);
                return legacy;
            }
            catch (BackendFailure error) { if (error.Status == HttpStatusCode.Unauthorized) return null; throw; }
        }

        public async Task<ClientState> Bind(string input, string profile)
        {
            string[] parts = (input ?? "").Split((char[])null, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0 || parts.Length > 2)
                throw new InvalidOperationException("请输入后台生成的一次性绑定码。");
            if (parts.Length == 2 && (Backend.Origin(parts[0]).GetLeftPart(UriPartial.Authority) != Origin))
                throw new InvalidOperationException("请使用抖作台线上后台生成的绑定码。");

            ClientState state = await Backend.Enroll(Origin, parts[parts.Length - 1]);
            var info = await Backend.BindingState(state);
            if (Json.Text(info, "profile") != profile) throw new InvalidOperationException("绑定账号已切换，请重试。");
            state.Save(true, profile);
            return state;
        }

        public static List<LocalAuthorization> Authorizations(ClientState state)
        {
            if (state.Authorizations == null)
            {
                state.Authorizations = new List<LocalAuthorization>();
                if (!String.IsNullOrEmpty(state.AuthorizedAccount))
                    state.Authorizations.Add(new LocalAuthorization { AccountId = state.AuthorizedAccount });
            }
            return state.Authorizations;
        }

        public string AuthorizationDirectory(string profile, ClientState state, string slot)
        {
            if (slot == null) return null;
            Guid device, id;
            if (!Regex.IsMatch(profile ?? "", @"\A[a-f0-9]{64}\z") || !Guid.TryParse(state.DeviceId, out device) ||
                !Guid.TryParseExact(slot, "N", out id)) throw new InvalidOperationException("本机授权目录无效。");
            return Path.Combine(Home, "auth", profile, device.ToString("N"), id.ToString("N"));
        }

        public void ForgetAuthorization(string profile, ClientState state, string slot)
        {
            if (slot == null) return;
            string directory = AuthorizationDirectory(profile, state, slot);
            try
            {
                if (Directory.Exists(directory) && (File.GetAttributes(directory) & FileAttributes.ReparsePoint) == 0)
                    Directory.Delete(directory, true);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        public void Dispose() { }
    }
}
