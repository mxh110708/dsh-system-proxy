import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import z from '@deepseek-ai/schemastery';
import { brandString } from '@deepseek-ai/dsh-brand';
import { installProxyFromEnvironment } from '@deepseek-ai/dsh-http-proxy';
import {
  DEFAULT_NO_PROXY,
  buildEffectiveProxyEnv,
  formatProxyHelp,
  formatProxyStatus,
  normalizeConfig,
  parseProxyCommandArgs,
  parseWindowsRegOutput,
  toLaunchEnvMap,
} from './core.js';

const execFileAsync = promisify(execFile);
const WIN_INET_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

export const name = 'system-proxy';

export const Config = z.object({
  mode: z
    .union(['auto', 'manual', 'off'])
    .default('auto')
    .volatile()
    .description('代理模式: auto=自动读取 Windows 系统代理，manual=手动指定，off=关闭'),
  proxyUrl: z
    .string()
    .default('')
    .volatile()
    .description('手动代理地址（manual 模式使用，例如 http://127.0.0.1:2080）'),
  bypassEnabled: z
    .boolean()
    .default(true)
    .volatile()
    .description('启用直连白名单（关闭后除本机回环外全部流量走代理，已配置的域名列表会保留）'),
  noProxy: z
    .array(z.string())
    .default([...DEFAULT_NO_PROXY])
    .volatile()
    .description('直连白名单域名（默认预置 deepseek.com、deepseeksvc.com、npmmirror.com，本机回环由 DSH 自动直连）'),
  pollIntervalSec: z
    .natural()
    .min(0)
    .max(3600)
    .default(30)
    .volatile()
    .description('auto 模式下定时检测系统代理变化的间隔秒数（0 表示仅启动和手动 /proxy sync 时检测）'),
  windowsGitSchannel: z
    .boolean()
    .default(true)
    .volatile()
    .description('Windows 下走代理时自动设置 GIT_SSL_BACKEND=schannel，避免 Git 报 OpenSSL 证书错误'),
});

function unwrap(val) {
  return val && typeof val.get === 'function' ? val.get() : val;
}

function readLiveConfig(raw = {}) {
  return normalizeConfig({
    mode: unwrap(raw.mode),
    proxyUrl: unwrap(raw.proxyUrl),
    bypassEnabled: unwrap(raw.bypassEnabled),
    noProxy: unwrap(raw.noProxy),
    pollIntervalSec: unwrap(raw.pollIntervalSec),
    windowsGitSchannel: unwrap(raw.windowsGitSchannel),
  });
}

async function detectSystemProxy(logger) {
  if (process.platform !== 'win32') {
    return { enabled: false, noProxy: [], rawProxyServer: '' };
  }
  try {
    const { stdout } = await execFileAsync('reg', ['query', WIN_INET_KEY], {
      windowsHide: true,
      timeout: 3000,
      encoding: 'utf8',
    });
    return parseWindowsRegOutput(stdout);
  } catch (error) {
    logger?.warn?.(
      `system-proxy: failed to read Windows system proxy (${error instanceof Error ? error.message : String(error)})`,
    );
    return { enabled: false, noProxy: [], rawProxyServer: '' };
  }
}

export function apply(ctx, rawConfig) {
  let config = readLiveConfig(rawConfig);
  let currentDispose = null;
  let currentSignature = null;
  let lastSystemProxy = null;
  let lastEffective = null;
  let disposed = false;
  let timer = null;
  let queue = Promise.resolve();

  let savedGitSslBackend;
  let savedGitConfigParams;
  let gitSslOverridden = false;

  function applyGitSslBackend(shouldEnable) {
    if (process.platform !== 'win32') return;
    if (shouldEnable) {
      if (!gitSslOverridden) {
        savedGitSslBackend = process.env.GIT_SSL_BACKEND;
        savedGitConfigParams = process.env.GIT_CONFIG_PARAMETERS;
        if (!process.env.GIT_SSL_BACKEND) {
          process.env.GIT_SSL_BACKEND = 'schannel';
        }
        if (!String(process.env.GIT_CONFIG_PARAMETERS || '').includes('http.sslBackend')) {
          process.env.GIT_CONFIG_PARAMETERS = savedGitConfigParams
            ? `${savedGitConfigParams} 'http.sslBackend=schannel'`
            : "'http.sslBackend=schannel'";
        }
        gitSslOverridden = true;
      }
    } else if (gitSslOverridden) {
      if (savedGitSslBackend === undefined) {
        delete process.env.GIT_SSL_BACKEND;
      } else {
        process.env.GIT_SSL_BACKEND = savedGitSslBackend;
      }
      if (savedGitConfigParams === undefined) {
        delete process.env.GIT_CONFIG_PARAMETERS;
      } else {
        process.env.GIT_CONFIG_PARAMETERS = savedGitConfigParams;
      }
      gitSslOverridden = false;
    }
  }

  function restartTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (!disposed && config.mode === 'auto' && config.pollIntervalSec > 0) {
      timer = setInterval(() => {
        void syncProxy();
      }, config.pollIntervalSec * 1000);
      timer.unref?.();
    }
  }

  async function doSync({ force = false } = {}) {
    if (disposed) return lastEffective;

    const systemProxy = config.mode === 'auto' ? await detectSystemProxy(ctx.logger) : lastSystemProxy;
    if (config.mode === 'auto') lastSystemProxy = systemProxy;

    const next = buildEffectiveProxyEnv(config, systemProxy);
    lastEffective = next;

    if (!force && next.signature === currentSignature) {
      applyGitSslBackend(next.active && config.windowsGitSchannel);
      return next;
    }

    if (currentDispose) {
      try {
        currentDispose();
      } catch {
        // Ignore cleanup errors from prior dispatcher
      }
      currentDispose = null;
    }

    if (next.active) {
      currentDispose = await installProxyFromEnvironment(toLaunchEnvMap(next.env), (msg) => {
        ctx.logger?.warn?.(`system-proxy: ${msg}`);
      });
      ctx.logger?.info?.(
        `system-proxy: active (${next.source}) -> ${next.httpsProxy || next.httpProxy}`,
      );
    } else if (currentSignature !== null) {
      ctx.logger?.info?.(`system-proxy: direct (${next.source})`);
    }

    applyGitSslBackend(next.active && config.windowsGitSchannel);
    currentSignature = next.signature;
    return next;
  }

  function syncProxy(options) {
    queue = queue.then(() => doSync(options)).catch((error) => {
      ctx.logger?.warn?.(
        `system-proxy: sync error (${error instanceof Error ? error.message : String(error)})`,
      );
      return lastEffective;
    });
    return queue;
  }

  async function persistPatch(patch) {
    config = normalizeConfig({ ...config, ...patch });
    restartTimer();
    await syncProxy({ force: true });
    const entry = ctx.fiber?.entry;
    const editor = ctx.get('configEditor');
    if (!entry || !editor?.edit) {
      return { persisted: false };
    }
    await editor.edit(entry, (current) => ({
      ...(current && typeof current === 'object' ? current : {}),
      ...config,
    }));
    return { persisted: true };
  }

  ctx.on('loader/volatile-update', () => {
    config = readLiveConfig(rawConfig);
    restartTimer();
    void syncProxy({ force: true });
  });

  ctx.effect(() => {
    restartTimer();
    void syncProxy({ force: true });
    return () => {
      disposed = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (currentDispose) {
        try {
          currentDispose();
        } catch {
          // Ignore teardown errors
        }
        currentDispose = null;
      }
      applyGitSslBackend(false);
    };
  }, 'system-proxy lifecycle');

  ctx.inject(['commands'], (cmdCtx) => {
    cmdCtx.effect(() => {
      return cmdCtx.commands.register({
        definitionId: brandString('@mxh110708/dsh-system-proxy'),
        name: 'proxy',
        description: 'View or control DSH system/manual HTTP proxy (auto | manual <url> | sync | off)',
        handler: async (invocation) => {
          const parsed = parseProxyCommandArgs(invocation.rawInput);
          if (parsed.action === 'help') {
            return {
              kind: 'error',
              text: `${parsed.error}\n\n${formatProxyHelp()}`,
            };
          }

          if (parsed.action === 'status') {
            if (config.mode === 'auto') {
              await syncProxy();
            } else {
              lastSystemProxy = await detectSystemProxy(ctx.logger);
            }
            return {
              kind: 'success',
              text: formatProxyStatus(config, {
                systemProxy: lastSystemProxy,
                effective: lastEffective,
                gitSchannelActive:
                  process.env.GIT_SSL_BACKEND === 'schannel' ||
                  String(process.env.GIT_CONFIG_PARAMETERS || '').includes('http.sslBackend=schannel'),
              }),
            };
          }

          if (parsed.action === 'sync') {
            lastSystemProxy = await detectSystemProxy(ctx.logger);
            await syncProxy({ force: true });
            return {
              kind: 'success',
              text: `已完成系统代理同步。\n\n${formatProxyStatus(config, {
                systemProxy: lastSystemProxy,
                effective: lastEffective,
                gitSchannelActive:
                  process.env.GIT_SSL_BACKEND === 'schannel' ||
                  String(process.env.GIT_CONFIG_PARAMETERS || '').includes('http.sslBackend=schannel'),
              })}`,
            };
          }

          let patch = {};
          if (parsed.action === 'mode') {
            patch = { mode: parsed.mode };
          } else if (parsed.action === 'manual') {
            patch = { mode: 'manual', proxyUrl: parsed.proxyUrl };
          } else if (parsed.action === 'noproxy-toggle') {
            patch = { bypassEnabled: parsed.bypassEnabled };
          } else if (parsed.action === 'noproxy') {
            patch =
              parsed.noProxy.length > 0
                ? { bypassEnabled: true, noProxy: parsed.noProxy }
                : { noProxy: [] };
          } else if (parsed.action === 'noproxy-add') {
            patch = {
              bypassEnabled: true,
              noProxy: [...new Set([...config.noProxy, ...parsed.noProxy])],
            };
          } else if (parsed.action === 'noproxy-reset') {
            patch = { bypassEnabled: true, noProxy: [...DEFAULT_NO_PROXY] };
          }

          const { persisted } = await persistPatch(patch);
          const note = persisted
            ? '已保存配置并立即生效。'
            : '已在当前运行进程生效（未能自动写入配置文件，请在「插件」设置面板中保存）。';

          return {
            kind: 'success',
            text: `${note}\n\n${formatProxyStatus(config, {
              systemProxy: lastSystemProxy,
              effective: lastEffective,
              gitSchannelActive: process.env.GIT_SSL_BACKEND === 'schannel',
            })}`,
          };
        },
      });
    }, 'system-proxy command');
  });
}
