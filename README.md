# @mxh110708/dsh-system-proxy

零外部依赖、代码完全可审计的 **DeepSeek Harness (DSH)** 代理插件：自动读取并复用 Windows 当前系统代理（或手动指定 HTTP/HTTPS 代理），让 DSH 的网络请求与插件安装（`git` / `pnpm`）无需配置系统全局环境变量即可顺畅访问 GitHub，同时默认预置 DSH 官方服务与国内镜像直连白名单。

## 特性

- **零第三方依赖、无构建脚本**：纯 ESM JavaScript，仅调用 DSH 内置的 `@deepseek-ai/dsh-http-proxy` / `@deepseek-ai/schemastery` / `@deepseek-ai/dsh-brand`。
- **自动跟随 Windows 系统代理（`auto` 模式，默认）**：通过 Windows 注册表实时读取 `ProxyEnable` / `ProxyServer` / `ProxyOverride`，不硬编码端口，支持后台定时同步（默认每 30 秒）和 `/proxy sync` 立即同步。
- **支持手动指定代理（`manual` 模式）**：可在插件面板或 `/proxy http://127.0.0.1:2080` 中自由指定。
- **可选直连白名单（默认开启，可一键开关）**：预置 `deepseek.com`（覆盖 `api` / `platform` / `harness` / `chat`）、`deepseeksvc.com`、`npmmirror.com`（DSH 中国大陆镜像源）；可通过 `bypassEnabled` 开关或 `/proxy noproxy on | off` 随时启用或关闭，关闭时保留已保存的域名列表。
- **Windows Git 证书自动适配**：走代理时自动设置 `GIT_SSL_BACKEND=schannel`，避免 `git ls-remote` / `git clone` 报 OpenSSL 根证书校验失败。
- **可逆清理**：关闭或卸载插件后自动恢复原始 `undici` dispatcher 与环境变量。

## 安装

在 DSH 左侧 **插件 → + 添加插件** 中输入：

- GitHub 地址：`https://github.com/mxh110708/dsh-system-proxy`
- 或本地路径：`F:\Pywork\dsh-system-proxy`

## 使用 `/proxy` 命令

```text
/proxy                                # 查看当前代理与系统代理检测状态
/proxy auto                           # 自动读取 Windows 系统代理
/proxy manual http://127.0.0.1:2080   # 手动指定代理（也可 /proxy http://127.0.0.1:2080）
/proxy sync                           # 立即重新检测系统代理
/proxy noproxy on | off               # 启用或关闭直连白名单（保留已保存列表）
/proxy noproxy add example.com        # 追加直连域名
/proxy noproxy reset                  # 恢复预置直连白名单
/proxy noproxy none                   # 清空额外直连白名单
/proxy off                            # 关闭代理并恢复直连
```

## 本地测试

```bash
node --test test/core.test.mjs
```

## License

MIT
