using System;
using System.Drawing;
using System.Windows.Forms;

namespace DouyinClient
{
    internal sealed class DesktopTray : IDisposable
    {
        private readonly NotifyIcon icon;
        private readonly ContextMenuStrip menu;

        public DesktopTray(Icon appIcon, Action reveal, Action quit, Func<bool> darkTheme)
        {
            menu = new ContextMenuStrip { ShowImageMargin = false, Font = SystemFonts.MessageBoxFont };
            menu.Items.Add("打开抖作台", null, delegate { reveal(); });
            menu.Items.Add("退出", null, delegate { quit(); });
            menu.Padding = new Padding(4);
            menu.Opening += delegate {
                bool dark = darkTheme();
                var colors = new TrayColors(dark);
                menu.Renderer = new ToolStripProfessionalRenderer(colors) { RoundedEdges = true };
                menu.BackColor = colors.ToolStripDropDownBackground;
                menu.ForeColor = dark ? Color.FromArgb(245, 245, 245) : Color.FromArgb(23, 23, 23);
            };
            icon = new NotifyIcon { Icon = appIcon, Text = "抖作台", ContextMenuStrip = menu, Visible = true };
            icon.MouseClick += delegate(object sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) reveal(); };
        }

        public void Dispose()
        {
            icon.Visible = false;
            icon.Dispose();
            menu.Dispose();
        }

        private sealed class TrayColors : ProfessionalColorTable
        {
            private readonly bool dark;
            public TrayColors(bool dark) { this.dark = dark; UseSystemColors = false; }
            public override Color ToolStripDropDownBackground { get { return dark ? Color.FromArgb(27, 27, 28) : Color.White; } }
            public override Color MenuBorder { get { return dark ? Color.FromArgb(65, 65, 67) : Color.FromArgb(218, 218, 220); } }
            public override Color MenuItemBorder { get { return MenuItemSelected; } }
            public override Color MenuItemSelected { get { return dark ? Color.FromArgb(55, 55, 57) : Color.FromArgb(238, 239, 240); } }
        }
    }
}
