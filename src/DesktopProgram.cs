using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("抖作台")]
[assembly: System.Reflection.AssemblyProduct("抖作台")]
[assembly: System.Reflection.AssemblyDescription("通过抖音开放 CLI 管理账号、作品和评论")]
#if !ONLINE_DESKTOP
[assembly: System.Reflection.AssemblyFileVersion("1.0.3.0")]
#endif

namespace DouyinClient
{
    internal static class DesktopProgram
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

        [STAThread]
        public static void Main()
        {
            string name = @"Local\DouyinCliDesktop." + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value;
            bool first;
            using (var mutex = new Mutex(true, name, out first))
            using (var activate = new EventWaitHandle(false, EventResetMode.AutoReset, name + ".open"))
            {
                if (!first) { activate.Set(); return; }
                SetCurrentProcessExplicitAppUserModelID("DouZuoTai.Desktop");
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
#if ONLINE_DESKTOP
                DesktopUpdater.CleanFinishedUpdates();
#endif
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var window = new DesktopWindow(activate)) Application.Run(window);
            }
        }
    }

    internal sealed class DesktopWindow : Form
    {
        private const int WindowCaption = 0x00C00000;
        private const int WindowResizeFrame = 0x00040000;
        private const int WindowSystemMenu = 0x00080000;
        private const int WindowMinimizeBox = 0x00020000;
        private const int WindowMaximizeBox = 0x00010000;
        private const int GetMinMaxInfo = 0x0024;
        private const int CalculateNonClientSize = 0x0083;
        private const int NonClientHitTest = 0x0084;
        private const int DwmCornerPreference = 33;
        private const int DwmBorderColor = 34;
        private const int ResizeGrip = 4;
        private static readonly Color StartupColor = Color.FromArgb(17, 17, 18);
        private readonly DesktopRuntime runtime = new DesktopRuntime();
        private readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill, Visible = false };
        private readonly Label loading = new Label { Text = "正在启动抖作台…", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter };
        private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 1000 };
        private readonly RegisteredWaitHandle activation;
        private ClientState device;
        private DeviceSnapshot snapshot = new DeviceSnapshot();
        private bool checking, executing, sending, authBusy, closing;
        private DateTime nextReport, nextCheck, nextJob;
        private string qrBinary;
        private Color frameLeft = StartupColor;
        private Color frameRight = StartupColor;
        private int frameSplit;
        private bool nativeCorners = true;
#if ONLINE_DESKTOP
        private readonly DesktopTray tray;
        private bool quitRequested;
        private DesktopAccount deviceAccount;
        private int accountSyncGeneration;
        private readonly Dictionary<string, DeviceSnapshot> accountSnapshots = new Dictionary<string, DeviceSnapshot>();
        private string qrSlot, qrTarget;
#endif

        public DesktopWindow(EventWaitHandle activate)
        {
            Text = "抖作台";
            Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.None;
            MinimumSize = new Size(360, 520);
            Size = new Size(1320, 850);
            Padding = new Padding(ResizeGrip);
            BackColor = StartupColor;
            web.DefaultBackgroundColor = StartupColor;
            loading.ForeColor = Color.Gainsboro;
            loading.Font = new Font("Microsoft YaHei UI", 10);
            Controls.Add(web);
            Controls.Add(loading);
#if ONLINE_DESKTOP
            tray = new DesktopTray(Icon, Reveal, ExitDesktop, () => frameRight.GetBrightness() < 0.5f);
#endif
            Shown += async delegate { await Open(); };
            timer.Tick += async delegate { await Tick(); };
            activation = ThreadPool.RegisterWaitForSingleObject(activate, delegate {
                if (!IsDisposed && IsHandleCreated) BeginInvoke((Action)Reveal);
            }, null, Timeout.Infinite, false);
            FormClosing += delegate(object sender, FormClosingEventArgs e) {
#if ONLINE_DESKTOP
                if (!quitRequested && e.CloseReason == CloseReason.UserClosing)
                {
                    e.Cancel = true;
                    Hide();
                    return;
                }
#endif
                closing = true;
                timer.Stop();
                activation.Unregister(null);
                runtime.Dispose();
            };
            FormClosed += delegate {
                timer.Dispose();
#if ONLINE_DESKTOP
                tray.Dispose();
#endif
            };
        }

        private void Reveal()
        {
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
        }

#if ONLINE_DESKTOP
        private void ExitDesktop()
        {
            quitRequested = true;
            Close();
        }
#endif

        private async Task Open()
        {
            try
            {
                CoreWebView2Environment.GetAvailableBrowserVersionString();
                device = await runtime.Start();
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(runtime.Home, "WebView2"));
                await web.EnsureCoreWebView2Async(env);
                var view = web.CoreWebView2;
                view.Settings.AreDevToolsEnabled = false;
                view.Settings.IsZoomControlEnabled = false;
                view.Settings.IsNonClientRegionSupportEnabled = true;
                var marker = "Object.defineProperty(window,'__DOUYIN_DESKTOP__',{value:true});";
#if ONLINE_DESKTOP
                marker += "Object.defineProperty(window,'__DOUYIN_DESKTOP_CLOUD__',{value:true});";
                marker += "Object.defineProperty(window,'__DOUYIN_DEVICE_SCOPE__',{value:true});";
                marker += "Object.defineProperty(window,'__DOUYIN_MULTI_ACCOUNT__',{value:true});";
                marker += "Object.defineProperty(window,'__DOUYIN_DESKTOP_VERSION__',{value:" + Json.Write(DesktopUpdater.VersionLabel) + "});";
#endif
                await view.AddScriptToExecuteOnDocumentCreatedAsync(marker);
                view.WebMessageReceived += async (sender, e) => await Receive(e);
                view.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) {
                    e.Handled = true;
                    if (e.IsUserInitiated) OpenExternal(e.Uri);
                };
                view.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e) {
                    if (IsDashboard(e.Uri)) return;
                    e.Cancel = true;
                    if (e.IsUserInitiated) OpenExternal(e.Uri);
                };
                view.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e) {
                    if (!e.IsSuccess && !web.Visible) { loading.Text = "工作台页面未能打开。"; return; }
                    if (e.IsSuccess) { loading.Visible = false; web.Visible = true; web.BringToFront(); }
                };
#if ONLINE_DESKTOP
                view.Navigate(DesktopRuntime.Origin + "/");
#else
                var request = env.CreateWebResourceRequest(DesktopRuntime.Origin + "/desktop/launch", "GET", null,
                    "Authorization: Bearer " + runtime.Key);
                view.NavigateWithWebResourceRequest(request);
#endif
                timer.Start();
                await Tick();
            }
            catch (WebView2RuntimeNotFoundException) { loading.Text = "未检测到 Microsoft Edge WebView2 运行时。安装后重新打开客户端。"; runtime.Dispose(); }
            catch (Exception error) { if (!closing) loading.Text = error.Message; runtime.Dispose(); }
        }

        private static bool IsDashboard(string location)
        {
            Uri uri;
            return Uri.TryCreate(location, UriKind.Absolute, out uri) && uri.GetLeftPart(UriPartial.Authority) == DesktopRuntime.Origin;
        }

        private static void OpenExternal(string location)
        {
            Uri uri;
            if (!Uri.TryCreate(location, UriKind.Absolute, out uri) || uri.Scheme != Uri.UriSchemeHttps || !String.IsNullOrEmpty(uri.UserInfo)) return;
            try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception) { }
        }

        private async Task Receive(CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!IsDashboard(e.Source) || closing) return;
            Dictionary<string, object> message;
            try { message = Json.Parse(e.TryGetWebMessageAsString()); }
            catch (Exception) { return; }
            int id = Json.Number(message, "id", -1);
            string action = Json.Text(message, "action");
            if (action == "frame") { ApplyFrame(message); return; }
            if (action == "minimize") { WindowState = FormWindowState.Minimized; return; }
            if (action == "maximize") { ToggleMaximize(); return; }
            if (action == "close") { Close(); return; }
            if (id < 0) return;
            if (action == "status") { Reply(id, State(), null); return; }
#if ONLINE_DESKTOP
            if (action == "cancelScan")
            {
                if (!authBusy) CancelPendingScan();
                Reply(id, null, null);
                return;
            }
            if (action == "refreshDeviceAuthorization")
            {
                try { await Report(); Reply(id, State(), null); }
                catch (Exception) { Reply(id, null, "无法刷新本机授权，请稍后重试。"); }
                return;
            }
            if (action == "syncDeviceAccount")
            {
                await SyncDeviceAccount(id);
                return;
            }
            if (action == "suspendDevice")
            {
                accountSyncGeneration++;
                CancelPendingScan();
                deviceAccount = null;
                device = null;
                accountSnapshots.Clear();
                Reply(id, State(), null);
                return;
            }
            if (action == "installDesktopUpdate")
            {
                if (!new Uri(e.Source).AbsolutePath.StartsWith("/admin/", StringComparison.Ordinal)) return;
                await InstallDesktopUpdate(id);
                return;
            }
            if (action == "ownerSetup" || action == "clearOwnerSetup")
            {
                var path = new Uri(e.Source).AbsolutePath.TrimEnd('/');
                if (path != "/admin/register") return;
                if (action == "ownerSetup") Reply(id, runtime.ReadOwnerSetup(), null);
                else
                {
                    runtime.ClearOwnerSetup();
                    Reply(id, null, null);
                }
                return;
            }
#endif
            bool supported = action == "install" || action == "scan" || action == "confirmScan";
#if ONLINE_DESKTOP
            supported = supported || action == "bind";
#endif
            if (!supported) { Reply(id, null, "无法识别此操作。"); return; }
            if (authBusy || executing || checking || sending) { Reply(id, null, "设备正在执行操作，请稍后再试。"); return; }
            authBusy = true;
            try
            {
#if ONLINE_DESKTOP
                if (action == "bind")
                {
                    if (deviceAccount == null) throw new InvalidOperationException("请登录后台后绑定此电脑。");
                    if (device != null) throw new InvalidOperationException("此电脑已绑定。");
                    string profile = deviceAccount.Profile;
                    ClientState bound = await runtime.Bind(Json.Text(message, "code"), profile);
                    if (deviceAccount == null || deviceAccount.Profile != profile) return;
                    device = bound;
                    nextReport = DateTime.UtcNow;
                    Reply(id, State(), null);
                    return;
                }
#endif
                if (action == "install")
                {
                    if (OfficialCli.Find() == null || snapshot.CliStatus == "failed") await OfficialCli.Install();
                    await RefreshSnapshot();
                    if (snapshot.CliStatus != "ready") throw new InvalidOperationException("抖音 CLI 安装后检查失败。");
                    Reply(id, State(), null);
                    return;
                }
                if (action == "scan") qrBinary = OfficialCli.Find();
                if (qrBinary == null) throw new InvalidOperationException("请先安装抖音 CLI。");
#if ONLINE_DESKTOP
                if (device == null || deviceAccount == null) throw new InvalidOperationException("请先绑定此电脑。");
                string targetDevice = Json.Text(message, "deviceId");
                if (!String.IsNullOrEmpty(targetDevice) && targetDevice != device.DeviceId)
                    throw new InvalidOperationException("请在这条抖音账号绑定的电脑上重新扫码。");
                ClientState scanDevice = device;
                string scanProfile = deviceAccount.Profile;
                if (action == "scan")
                {
                    CancelPendingScan();
                    if (qrBinary == null) qrBinary = OfficialCli.Find();
                    qrTarget = Json.Text(message, "accountId");
                    if (DesktopRuntime.Authorizations(scanDevice).Count >= 12 && String.IsNullOrEmpty(qrTarget))
                        throw new InvalidOperationException("这台设备已达到 12 个抖音账号的上限。");
                    qrSlot = Guid.NewGuid().ToString("N");
                }
                if (qrSlot == null) throw new InvalidOperationException("二维码已失效，请关闭弹窗并重新扫码。");
                string scanSlot = qrSlot;
                string authDirectory = runtime.AuthorizationDirectory(scanProfile, scanDevice, scanSlot);
                string args = action == "scan" ? "auth login --begin --force --output json" : "auth login --complete --output json";
                var result = await OfficialCli.Command(qrBinary, args, authDirectory: authDirectory);
#else
                string args = action == "scan" ? "auth login --begin --output json" : "auth login --complete --output json";
                var result = await OfficialCli.Command(qrBinary, args);
#endif
                string status = Json.Text(result, "status");
                if (status == "success")
                {
                    qrBinary = null;
#if ONLINE_DESKTOP
                    var authorized = await OfficialCli.ReadStatus(authDirectory);
                    if (device != scanDevice || deviceAccount == null || deviceAccount.Profile != scanProfile) return;
                    if (!authorized.LoggedIn || String.IsNullOrEmpty(authorized.AccountId))
                        throw new InvalidOperationException("未读取到抖音账号，请重新扫码。");
                    if (!String.IsNullOrEmpty(qrTarget) && qrTarget != authorized.AccountId)
                    {
                        CancelPendingScan();
                        throw new InvalidOperationException("扫码账号和所选账号不同，请关闭后使用「添加账号」。");
                    }
                    var slots = DesktopRuntime.Authorizations(scanDevice);
                    var existing = slots.FirstOrDefault(item => item.AccountId == authorized.AccountId);
                    bool added = existing == null;
                    if (added) existing = new LocalAuthorization { AccountId = authorized.AccountId };
                    string previousSlot = existing.Slot;
                    string previousNickname = existing.Nickname;
                    existing.Slot = scanSlot;
                    existing.Nickname = authorized.Nickname ?? previousNickname;
                    if (added) slots.Add(existing);
                    authorized.Nickname = DisplayName(existing);
                    qrSlot = null;
                    qrTarget = null;
                    try
                    {
                        scanDevice.Save(true, scanProfile);
                        await Backend.Heartbeat(scanDevice, authorized, true, accountSnapshots.Values);
                    }
                    catch
                    {
                        if (added) slots.Remove(existing);
                        else { existing.Slot = previousSlot; existing.Nickname = previousNickname; }
                        scanDevice.Save(true, scanProfile);
                        runtime.ForgetAuthorization(scanProfile, scanDevice, scanSlot);
                        throw;
                    }
                    if (device != scanDevice || deviceAccount == null || deviceAccount.Profile != scanProfile) return;
                    accountSnapshots[authorized.AccountId] = authorized;
                    runtime.ForgetAuthorization(scanProfile, scanDevice, previousSlot);
                    nextReport = DateTime.UtcNow;
#else
                    await RefreshSnapshot();
#endif
                }
                string image = null;
                if (status == "pending" && action == "scan")
                {
                    string path = Json.Text(result, "qr_image_path");
                    if (String.IsNullOrEmpty(path) || !Path.IsPathRooted(path) || !File.Exists(path) || new FileInfo(path).Length > 1024 * 1024)
                        throw new InvalidOperationException("抖音 CLI 没有返回可显示的二维码。");
                    image = "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(path));
                }
                Reply(id, new { status = status, image = image, expires = Json.Text(result, "expires_at"),
                    retry = Json.Number(result, "retry_after_seconds", 3), device = State() }, null);
            }
            catch (Exception error)
            {
#if ONLINE_DESKTOP
                if (action == "scan" || action == "confirmScan") CancelPendingScan();
#endif
                string fallback = action == "bind" ? "暂时无法绑定此电脑，请稍后重试。" : "抖音 CLI 暂不可用，请重试。";
                Reply(id, null, error is InvalidOperationException || error is BackendFailure ? error.Message : fallback);
            }
            finally { authBusy = false; }
        }

        private void Reply(int id, object result, string error)
        {
            if (!closing && web.CoreWebView2 != null && IsDashboard(web.CoreWebView2.Source))
                web.CoreWebView2.PostWebMessageAsJson(Json.Write(new { id = id, result = result, error = error }));
        }

#if ONLINE_DESKTOP
        private static string DisplayName(LocalAuthorization authorization)
        {
            string id = authorization.AccountId;
            return authorization.Nickname ?? ("抖音账号 · " + id.Substring(Math.Max(0, id.Length - 4)));
        }

        private void CancelPendingScan()
        {
            if (qrSlot != null && deviceAccount != null && device != null)
                runtime.ForgetAuthorization(deviceAccount.Profile, device, qrSlot);
            qrSlot = null;
            qrTarget = null;
            qrBinary = null;
        }

        private async Task SyncDeviceAccount(int id)
        {
            int generation = ++accountSyncGeneration;
            try
            {
                var cookies = await web.CoreWebView2.CookieManager.GetCookiesAsync(DesktopRuntime.Origin);
                var cookie = cookies.FirstOrDefault(entry => entry.Name == "framedock_local_session");
                DesktopAccount account = await runtime.ReadAccount(cookie == null ? null : cookie.Value);
                if (closing || generation != accountSyncGeneration) return;
                if (deviceAccount == null || account == null || deviceAccount.Profile != account.Profile)
                {
                    CancelPendingScan();
                    deviceAccount = null;
                    device = null;
                    accountSnapshots.Clear();
                    ClientState binding = await runtime.ReadAccountBinding(account);
                    if (closing || generation != accountSyncGeneration) return;
                    deviceAccount = account;
                    device = binding;
                    nextReport = DateTime.UtcNow;
                    nextCheck = DateTime.UtcNow;
                }
                Reply(id, State(), null);
            }
            catch (Exception)
            {
                if (generation == accountSyncGeneration) Reply(id, null, "无法确认本机的绑定状态，请重试。");
            }
        }

        private async Task InstallDesktopUpdate(int id)
        {
            if (authBusy || executing || checking)
            {
                Reply(id, null, "设备正在执行操作，请稍后再试。");
                return;
            }
            authBusy = true;
            string stage = null;
            try
            {
                stage = await DesktopUpdater.Prepare();
                if (closing) return;
                DesktopUpdater.StartInstaller(stage);
                stage = null;
                Reply(id, true, null);
                ExitDesktop();
            }
            catch (Exception error)
            {
                Reply(id, null, error is InvalidOperationException ? error.Message : "更新未完成，请稍后重试。");
            }
            finally
            {
                DesktopUpdater.Discard(stage);
                authBusy = false;
            }
        }
#endif

        private object State()
        {
            DeviceSnapshot authorized = snapshot;
#if ONLINE_DESKTOP
            authorized = accountSnapshots.Values.FirstOrDefault(account => account.LoggedIn);
#endif
            return new { cli = snapshot.CliStatus, version = snapshot.Version, authorized = authorized != null && authorized.LoggedIn,
                nickname = authorized == null ? null : authorized.Nickname, linked = device != null, deviceId = device == null ? null : device.DeviceId };
        }

        private async Task RefreshSnapshot()
        {
            checking = true;
            try
            {
#if ONLINE_DESKTOP
                ClientState bound = device;
                DesktopAccount owner = deviceAccount;
                snapshot = await OfficialCli.ReadHealth();
                if (bound != null && owner != null && device == bound)
                {
                    var states = new Dictionary<string, DeviceSnapshot>();
                    foreach (LocalAuthorization slot in DesktopRuntime.Authorizations(bound).ToArray())
                    {
                        if (device != bound) return;
                        var status = await OfficialCli.ReadStatus(runtime.AuthorizationDirectory(owner.Profile, bound, slot.Slot), snapshot);
                        if (status.AccountId != slot.AccountId)
                            status = new DeviceSnapshot { AccountId = slot.AccountId, Authorization = status.NotSignedIn || status.AccountId != null ? "expired" : "unknown" };
                        if (status.Nickname != null) slot.Nickname = status.Nickname;
                        status.Nickname = DisplayName(slot);
                        states[slot.AccountId] = status;
                    }
                    if (device == bound)
                    {
                        accountSnapshots.Clear();
                        foreach (var pair in states) accountSnapshots.Add(pair.Key, pair.Value);
                    }
                }
#else
                snapshot = await OfficialCli.ReadStatus();
#endif
                await Report();
            }
            finally { checking = false; nextCheck = DateTime.UtcNow.AddMinutes(2); }
        }

        private async Task Report()
        {
            if (sending || device == null || closing) return;
            sending = true;
            nextReport = DateTime.UtcNow.AddSeconds(20);
            ClientState bound = device;
#if ONLINE_DESKTOP
            string profile = deviceAccount == null ? null : deviceAccount.Profile;
#endif
            try
            {
                bool expired = false;
                try
                {
#if ONLINE_DESKTOP
                    var response = await Backend.Heartbeat(bound, snapshot, false, accountSnapshots.Values);
                    if (profile != null && device == bound)
                    {
                        var reportedId = Json.Text(response, "id") ?? bound.DeviceId;
                        object raw;
                        var removed = response.TryGetValue("removedAccountIds", out raw) ? raw as System.Collections.IList : null;
                        var revoked = removed == null ? new LocalAuthorization[0] : DesktopRuntime.Authorizations(bound)
                            .Where(slot => removed.Contains(slot.AccountId)).ToArray();
                        if (reportedId != bound.DeviceId || revoked.Length > 0)
                        {
                            bound.DeviceId = reportedId;
                            foreach (var slot in revoked)
                            {
                                DesktopRuntime.Authorizations(bound).Remove(slot);
                                accountSnapshots.Remove(slot.AccountId);
                                runtime.ForgetAuthorization(profile, bound, slot.Slot);
                            }
                            bound.Save(true, profile);
                        }
                    }
#else
                    await Backend.Heartbeat(bound, snapshot);
#endif
                }
                catch (BackendFailure error) { expired = error.Status == HttpStatusCode.Unauthorized; if (!expired) throw; }
                if (expired && !closing && device == bound)
                {
#if ONLINE_DESKTOP
                    device = null;
                    accountSnapshots.Clear();
                    if (profile != null) ClientState.Clear(true, profile);
#else
                    device = await runtime.Attach();
#endif
                }
            }
            finally { sending = false; }
        }

        private async Task Tick()
        {
            if (closing) return;
            try
            {
                DateTime now = DateTime.UtcNow;
                if (now >= nextReport && !checking && !authBusy) await Report();
                if (!authBusy && !checking && !executing && now >= nextCheck) await RefreshSnapshot();
                if (device != null && !authBusy && !checking && !executing && now >= nextJob &&
#if ONLINE_DESKTOP
                    deviceAccount != null && accountSnapshots.Values.Any(account => account.LoggedIn))
#else
                    snapshot.LoggedIn)
#endif
                {
                    nextJob = DateTime.UtcNow.AddSeconds(2);
                    executing = true;
                    try
                    {
#if ONLINE_DESKTOP
                        ClientState bound = device;
                        string profile = deviceAccount.Profile;
                        if (await DeviceJobs.Poll(bound, ChooseMedia, accountId => {
                            var slot = DesktopRuntime.Authorizations(bound).FirstOrDefault(item => item.AccountId == accountId);
                            if (device != bound || slot == null) throw new CliFailure("AUTH_REQUIRED");
                            return runtime.AuthorizationDirectory(profile, bound, slot.Slot);
                        })) nextCheck = DateTime.UtcNow;
#else
                        if (await DeviceJobs.Poll(device, ChooseMedia)) nextCheck = DateTime.UtcNow;
#endif
                    }
                    finally { executing = false; }
                }
            }
            catch (Exception) { }
        }

        private string ChooseMedia(string kind)
        {
            using (var dialog = new OpenFileDialog { CheckFileExists = true, Multiselect = false, RestoreDirectory = true,
                Title = kind == "video" ? "选择要上传的视频" : "选择要上传的封面",
                Filter = kind == "video" ? "视频文件|*.mp4;*.mov;*.m4v;*.webm;*.avi;*.mkv" : "图片文件|*.jpg;*.jpeg;*.png;*.webp;*.bmp" })
                return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : null;
        }

        private void ToggleMaximize()
        {
            WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
        }

        private static bool TryFrameColor(string hex, out Color color)
        {
            color = StartupColor;
            int rgb;
            if (hex == null || hex.Length != 6 || !Int32.TryParse(hex, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out rgb)) return false;
            color = Color.FromArgb(unchecked((int)0xFF000000) | rgb);
            return true;
        }

        private void ApplyFrame(Dictionary<string, object> message)
        {
            Color left, right;
            int split = Json.Number(message, "split", -1);
            if (split < 0 || split > 1000 || !TryFrameColor(Json.Text(message, "left"), out left) ||
                !TryFrameColor(Json.Text(message, "right"), out right)) return;
            if (frameLeft == left && frameRight == right && frameSplit == split) return;
            frameLeft = left;
            frameRight = right;
            frameSplit = split;
            web.DefaultBackgroundColor = right;
            Invalidate();
        }

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref uint value, int size);

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            uint noBorder = 0xFFFFFFFE;
            DwmSetWindowAttribute(Handle, DwmBorderColor, ref noBorder, sizeof(uint));
            uint roundCorners = 2;
            nativeCorners = DwmSetWindowAttribute(Handle, DwmCornerPreference, ref roundCorners, sizeof(uint)) == 0;
            UpdateWindowCorners();
        }

        private void UpdateWindowCorners()
        {
            if (nativeCorners || !IsHandleCreated) return;
            Region old = Region;
            if (WindowState == FormWindowState.Maximized)
            {
                Region = null;
            }
            else
            {
                int width = ClientSize.Width, height = ClientSize.Height;
                if (width <= 0 || height <= 0) return;
                int diameter = Math.Min(Math.Min(width, height), 16 * DeviceDpi / 96);
                using (var shape = new GraphicsPath())
                {
                    shape.AddArc(0, 0, diameter, diameter, 180, 90);
                    shape.AddArc(width - diameter, 0, diameter, diameter, 270, 90);
                    shape.AddArc(width - diameter, height - diameter, diameter, diameter, 0, 90);
                    shape.AddArc(0, height - diameter, diameter, diameter, 90, 90);
                    shape.CloseFigure();
                    Region = new Region(shape);
                }
            }
            if (old != null) old.Dispose();
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            var bounds = ClientRectangle;
            int split = Padding.Left + (int)Math.Round((bounds.Width - Padding.Horizontal) * frameSplit / 1000.0);
            if (frameSplit == 0 || frameLeft == frameRight || split <= 0 || split >= bounds.Width)
            {
                using (var brush = new SolidBrush(frameRight)) e.Graphics.FillRectangle(brush, bounds);
                return;
            }
            using (var left = new SolidBrush(frameLeft)) e.Graphics.FillRectangle(left, 0, 0, split, bounds.Height);
            using (var right = new SolidBrush(frameRight)) e.Graphics.FillRectangle(right, split, 0, bounds.Width - split, bounds.Height);
        }

        protected override CreateParams CreateParams
        {
            get
            {
                var parameters = base.CreateParams;
                parameters.Style |= WindowCaption | WindowResizeFrame | WindowSystemMenu | WindowMinimizeBox | WindowMaximizeBox;
                return parameters;
            }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (WindowState == FormWindowState.Minimized) return;
            Padding frame = WindowState == FormWindowState.Maximized ? Padding.Empty : new Padding(ResizeGrip);
            if (Padding != frame) Padding = frame;
            UpdateWindowCorners();
            Invalidate();
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MinMaxInfo
        {
            public Point Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize;
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == CalculateNonClientSize)
            {
                // Let Windows retain its window commands without drawing the standard caption.
                m.Result = IntPtr.Zero;
                return;
            }
            if (m.Msg == GetMinMaxInfo && m.LParam != IntPtr.Zero)
            {
                base.WndProc(ref m);
                var screen = Screen.FromHandle(m.HWnd);
                var work = screen.WorkingArea;
                var bounds = screen.Bounds;
                var limits = (MinMaxInfo)Marshal.PtrToStructure(m.LParam, typeof(MinMaxInfo));
                limits.MaxPosition = new Point(work.Left - bounds.Left, work.Top - bounds.Top);
                limits.MaxSize = new Point(work.Width, work.Height);
                Marshal.StructureToPtr(limits, m.LParam, false);
                return;
            }
            if (m.Msg == NonClientHitTest && WindowState == FormWindowState.Normal)
            {
                long point = m.LParam.ToInt64();
                Point client = PointToClient(new Point(unchecked((short)(point & 0xffff)), unchecked((short)((point >> 16) & 0xffff))));
                bool left = client.X < ResizeGrip, right = client.X >= ClientSize.Width - ResizeGrip;
                bool top = client.Y < ResizeGrip, bottom = client.Y >= ClientSize.Height - ResizeGrip;
                int hit = top ? (left ? 13 : right ? 14 : 12) : bottom ? (left ? 16 : right ? 17 : 15) : left ? 10 : right ? 11 : 0;
                if (hit != 0) { m.Result = (IntPtr)hit; return; }
            }
            base.WndProc(ref m);
        }
    }
}
