<p align="center">
  <img src="assets/douzuotai-mark.png" alt="抖作台" width="80">
</p>

<h1 align="center">抖作台 · DouZuoTai</h1>

<p align="center"><strong>面向抖音开放 CLI 的 Windows 客户端</strong><br>在一个工作台里管理授权账号、查看作品和收藏、检查设备在线状态。</p>

<p align="center">
  <a href="https://dycli.axiomcloud.cn/admin/login/">在线预览</a> ·
  <a href="https://github.com/07xiaoxiao/DouZuoTai/releases/latest">下载 Windows 版</a> ·
  <a href="#自部署后端">自部署后端</a> · <a href="#许可证">MIT 许可证</a>
</p>

## 使用方法

1. 下载 Windows x64 ZIP，完整解压后打开 `DouZuoTai.exe`。需要 Microsoft Edge WebView2 运行时。
2. 注册或登录抖作台账号。在「设备管理」点「绑定此电脑」。
3. 到「抖音账号」点「添加抖音账号」，用对应的抖音账号扫码授权。
4. 在「作品管理」或「历史与收藏」中选择已授权的账号后查询。

在线预览连接到同一工作台，可在浏览器注册和查看界面。扫码和查询由绑定的 Windows 电脑上的抖音官方 CLI 执行。后台账号与抖音账号分别登录。

## 功能

- **多账号授权**　同一台电脑可保留多个抖音账号的独立授权。支持重新授权和移除单个授权。
- **作品与收藏**　按所选账号查询已发布作品和收藏。页面会保留曾支持的功能入口，并标注官方 CLI 已下架的操作。
- **设备状态**　绑定本机后可查看在线、CLI 和授权状态。不同工作台账号的数据按账号隔离。
- **桌面集成**　支持系统托盘、应用内更新和中英文界面。侧栏显示客户端版本和抖音官方 CLI 版本。

## 从源码构建

需要 Windows x64、Windows PowerShell、.NET Framework 4.x 自带的 C# 编译器，以及 WebView2 运行时。

```powershell
git clone https://github.com/07xiaoxiao/DouZuoTai.git
cd DouZuoTai
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

构建脚本会从 NuGet 下载固定版本的 WebView2 SDK 并核对 SHA-256。输出位于 `artifacts/`，包含 Windows ZIP 和更新清单。也可以通过 `-WebView2Package` 指定已下载的同版本 SDK。

客户端默认连接 [抖作台线上工作台](https://dycli.axiomcloud.cn/admin/login/)。自建实例可在构建时指定自己的 HTTPS 地址：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 -BackendOrigin 'https://douzuotai.example.com'
```

抖音接口能力随官方调整，实际可用性取决于官方 CLI 版本和账号授权。

## 自部署后端

- `dashboard/` 包含 React 网页和 Node.js 后端，处理登录、设备绑定、公告、权限和抖音任务派发。
- `server/` 包含 Python 媒体服务，用于媒体库及兼容的 Muse 接口。
- 授权和抖音命令仍在绑定设备上运行。服务器不需要安装抖音 CLI。

部署需要 Node.js 22.13+、Python 3.11+ 和 HTTPS 反向代理。参见 [后端部署说明](deploy/README.md)。

## 许可证

采用 [MIT 许可证](LICENSE)，并保留 [第三方声明](THIRD_PARTY_NOTICES.md)。抖作台是独立第三方项目，与抖音官方无隶属关系。
