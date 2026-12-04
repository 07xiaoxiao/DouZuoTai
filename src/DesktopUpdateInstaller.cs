using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Windows.Forms;

namespace DouyinClient
{
    internal static class DesktopUpdateInstaller
    {
        [STAThread]
        public static void Main(string[] args)
        {
            int processId;
            long startedAt;
            if (args.Length != 2 || !Int32.TryParse(args[0], out processId) ||
                !Int64.TryParse(args[1], NumberStyles.None, CultureInfo.InvariantCulture, out startedAt)) return;
            string stage = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            if (!Path.GetFileName(stage).StartsWith(DesktopUpdateFiles.StagePrefix, StringComparison.Ordinal)) return;
            string root = Path.GetDirectoryName(stage);
            string app = Path.Combine(root, DesktopUpdateFiles.Executable);
            var changed = new List<string>();
            try
            {
                WaitForExit(processId, startedAt, app);
                string payload = Path.Combine(stage, "payload");
                foreach (string name in DesktopUpdateFiles.Names)
                {
                    string source = Path.Combine(payload, name);
                    string target = Path.Combine(root, name);
                    if (File.Exists(target)) File.Replace(source, target, Path.Combine(stage, name + ".previous"));
                    else File.Move(source, target);
                    changed.Add(name);
                }
                Launch(app, root);
                CleanupPayload(stage);
            }
            catch (Exception)
            {
                bool restored = true;
                for (int i = changed.Count - 1; i >= 0; i--)
                {
                    string name = changed[i];
                    string target = Path.Combine(root, name);
                    string backup = Path.Combine(stage, name + ".previous");
                    try
                    {
                        if (File.Exists(backup)) File.Replace(backup, target, null);
                        else File.Delete(target);
                    }
                    catch (IOException) { restored = false; }
                    catch (UnauthorizedAccessException) { restored = false; }
                }
                if (restored)
                {
                    try { Launch(app, root); } catch (Exception) { }
                    CleanupPayload(stage);
                }
                MessageBox.Show(restored ? "更新未完成。请重新打开抖作台后重试。"
                    : "更新未完成，恢复文件保留在 " + stage, "抖作台", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        private static void WaitForExit(int id, long startedAt, string app)
        {
            Process previous;
            try { previous = Process.GetProcessById(id); }
            catch (ArgumentException) { return; }
            using (previous)
            {
                if (previous.HasExited || previous.StartTime.ToUniversalTime().Ticks != startedAt) return;
                if (!String.Equals(previous.MainModule.FileName, app, StringComparison.OrdinalIgnoreCase) ||
                    !previous.WaitForExit(30000)) throw new IOException("The running desktop did not exit.");
            }
        }

        private static void Launch(string app, string root)
        {
            using (Process process = Process.Start(new ProcessStartInfo(app) { WorkingDirectory = root, UseShellExecute = false }))
                if (process == null) throw new IOException("The desktop did not start.");
        }

        private static void CleanupPayload(string stage)
        {
            try
            {
                foreach (string name in DesktopUpdateFiles.Names)
                {
                    File.Delete(Path.Combine(stage, name + ".previous"));
                    File.Delete(Path.Combine(stage, "payload", name));
                }
                File.WriteAllText(Path.Combine(stage, "finished"), "");
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
