# 部署抖作台

以下命令以 Linux 为例，从仓库根目录执行。Node.js 推荐 22.13 或更高版本。Python 需要 3.11 或更高版本。

## 准备配置

```sh
cp dashboard/.env.example dashboard/.env.local
cp server/.env.example server/.env
chmod 600 dashboard/.env.local server/.env
```

在 `dashboard/.env.local` 设置管理员账户密码、随机会话密钥和实际 HTTPS 地址 `FRAMEDOCK_ADMIN_PUBLIC_ORIGIN`。会话密钥可用 `openssl rand -hex 32` 生成。管理员密码至少 8 个字符。

在 `server/.env` 设置独立的 `FRAMEDOCK_KEY` 和 `FRAMEDOCK_PUBLIC_BASE`。两个服务应使用同一个 `people.sqlite`。从本文给定的工作目录启动时，示例里的相对路径会定位到同一个文件。使用其他工作目录时，建议将状态和配置路径改为绝对路径。

## 构建网页和启动服务

```sh
cd dashboard
npm ci
npm run build
npm run build:admin
node --env-file=.env.local dist-ssr/localAdminServer.js
```

在另一个终端从仓库根目录执行：

```sh
cd server
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 18610
```

生产环境可用 systemd 或其他进程管理器保持两个服务运行。安装 FFmpeg 可以生成视频缩略图。

## HTTPS 与客户端

用 [Nginx 配置示例](nginx.example.conf) 提供 `dashboard/dist`，并转发后台 API 和签名媒体链接。按自己的环境替换域名、证书路径与站点目录，运行 `nginx -t` 后重载。两个应用服务只需监听本机。打开站点的 `/admin/login/` 登录。

在 Windows 上按仓库 README 的 `-BackendOrigin` 参数编译客户端。若要在自建站点提供下载，将生成的 ZIP 和 `desktop-release.json` 放到 `dashboard/dist/downloads/`。应在网页重新构建后重新复制这两个文件。将来更新时，需要使用同一后端地址构建，并同时部署新 ZIP 和匹配的清单。

备份配置文件和运行数据时，请通过私有渠道保存。部署中产生的 `.env`、SQLite 数据库和媒体文件由站点单独管理。
