# 系统代理与自定义代理（System & Manual Proxy）

零第三方依赖的 DeepSeek Harness（DSH）代理插件。通过调用 DSH 内置的 `@deepseek-ai/dsh-http-proxy`，同时让 DSH 自身的网络请求与派生的子进程（`git`、`pnpm`、插件安装等）复用当前 Windows 系统代理或用户手动指定的 HTTP/HTTPS 代理。

## 预置直连白名单（默认生效）

以下 DSH 常用官方服务和国内镜像默认直连（自动匹配其全部子域名），本机回环地址（`localhost`、`127.0.0.1`、`::1`）由 DSH 自动直连：

- `deepseek.com`（覆盖 `api.deepseek.com`、`platform.deepseek.com`、`harness.deepseek.com`、`chat.deepseek.com` 等）
- `deepseeksvc.com`（覆盖 `dsh-otel-collector.deepseeksvc.com` 等官方服务域名）
- `npmmirror.com`（覆盖 `registry.npmmirror.com` 等 DSH 内置中国大陆镜像源）

海外域名（如 `github.com`、`*.github.io`、`cdn.jsdelivr.net`、`registry.npmjs.org`）则自动走代理。

## 配置项

- `mode`：`auto`（默认，自动读取 Windows 系统代理）/ `manual`（手动指定）/ `off`（关闭）
- `proxyUrl`：`manual` 模式下的代理地址（例如 `http://127.0.0.1:2080`）
- `bypassEnabled`：是否启用直连白名单（默认 `true`；关闭后除本机回环外全部流量走代理，已保存的白名单列表不会丢失）
- `noProxy`：直连白名单域名列表（默认已预置上述 DSH 常用域名）
- `pollIntervalSec`：`auto` 模式下检测系统代理变化的周期（默认 `30` 秒，`0` 表示仅启动和 `/proxy sync` 时检测）
- `windowsGitSchannel`：Windows 走代理时自动启用 `GIT_SSL_BACKEND=schannel`（默认 `true`），避免 Git 报 OpenSSL 证书错误

## 对话命令

- `/proxy`：查看当前代理状态、检测到的系统代理和直连白名单
- `/proxy auto`：切换为自动跟随系统代理并立即同步
- `/proxy manual http://127.0.0.1:2080`（或直接 `/proxy http://127.0.0.1:2080`）：切换为手动代理
- `/proxy sync`：立即重新检测并同步系统代理
- `/proxy noproxy on` / `off`（或 `/proxy bypass on` / `off`）：启用或关闭直连白名单（保留已保存列表）
- `/proxy noproxy add example.com`：追加直连域名
- `/proxy noproxy reset`：恢复预置直连白名单
- `/proxy noproxy none`：清空额外直连白名单
- `/proxy off`：关闭代理并恢复直连
