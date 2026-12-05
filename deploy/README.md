# 部署抖作台

以下命令以 Linux 为例，从仓库根目录执行。Node.js 推荐 22.13 或更高版本。

## 准备配置

```sh
cp dashboard/.env.example dashboard/.env.local
chmod 600 dashboard/.env.local
```

在 `dashboard/.env.local` 设置管理员账户密码、随机会话密钥和实际 HTTPS 地址 `FRAMEDOCK_ADMIN_PUBLIC_ORIGIN`。会话密钥可用 `openssl rand -hex 32` 生成。管理员密码至少 8 个字符。

后端把账号数据写入 `FRAMEDOCK_ADMIN_STATE_DIR`。媒体目录默认为状态目录下的 `media/`，可用 `DY_MEDIA_DIR` 指向已有目录。管理员文件放在媒体目录根部，普通账号仅可访问各自的 `member-…/` 目录。生产环境建议使用绝对路径，并让服务账号拥有这些目录的读写权限。

## 构建网页和启动服务

```sh
cd dashboard
npm ci
npm run build
npm run build:admin
node --env-file=.env.local dist-ssr/localAdminServer.js
```

生产环境可用 systemd 或其他进程管理器保持 Node.js 服务运行。

## HTTPS 与客户端

用 [Nginx 配置示例](nginx.example.conf) 提供 `dashboard/dist`，并转发后台 API 和健康检查。按自己的环境替换域名、证书路径与站点目录，运行 `nginx -t` 后重载。Node.js 服务只需监听本机。打开站点的 `/admin/login/` 登录。

在 Windows 上按仓库 README 的 `-BackendOrigin` 参数编译客户端。若要在自建站点提供下载，将生成的 ZIP 和 `desktop-release.json` 放到 `dashboard/dist/downloads/`。应在网页重新构建后重新复制这两个文件。将来更新时，需要使用同一后端地址构建，并同时部署新 ZIP 和匹配的清单。

备份配置文件和运行数据时，请通过私有渠道保存。部署中产生的 `.env`、SQLite 数据库和媒体文件由站点单独管理。
