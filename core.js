export const DEFAULT_NO_PROXY = [
  'deepseek.com',
  'deepseeksvc.com',
  'npmmirror.com',
];

const VALID_MODES = new Set(['auto', 'manual', 'off']);

export function normalizeConfig(raw = {}) {
  const mode = VALID_MODES.has(raw.mode) ? raw.mode : 'auto';
  const proxyUrl = typeof raw.proxyUrl === 'string' ? raw.proxyUrl.trim() : '';
  const bypassEnabled = raw.bypassEnabled !== undefined ? Boolean(raw.bypassEnabled) : true;
  const noProxy = Array.isArray(raw.noProxy)
    ? [...new Set(raw.noProxy.map((x) => String(x).trim()).filter(Boolean))]
    : [...DEFAULT_NO_PROXY];
  const rawPoll = Number(raw.pollIntervalSec);
  const pollIntervalSec =
    Number.isFinite(rawPoll) && rawPoll >= 0 ? Math.min(3600, Math.floor(rawPoll)) : 30;
  const windowsGitSchannel =
    raw.windowsGitSchannel !== undefined ? Boolean(raw.windowsGitSchannel) : true;

  return {
    mode,
    proxyUrl,
    bypassEnabled,
    noProxy,
    pollIntervalSec,
    windowsGitSchannel,
  };
}

export function normalizeProxyUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: '代理地址不能为空' };
  }
  const candidate = trimmed.includes('://') ? trimmed : `http://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: `无效的代理地址: "${trimmed}"` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `DSH 内置代理仅支持 http:// 或 https:// 协议，不支持 ${parsed.protocol}//`,
    };
  }
  if (!parsed.hostname) {
    return { ok: false, error: `代理地址缺少主机名: "${trimmed}"` };
  }
  const normalized = parsed.href.replace(/\/$/, '');
  return { ok: true, url: normalized };
}

function parseProxyOverride(rawOverride) {
  if (!rawOverride) return [];
  const result = [];
  for (const rawItem of String(rawOverride).split(/[;,\s]+/)) {
    const item = rawItem.trim();
    if (!item) continue;
    if (item.toLowerCase() === '<local>') continue;
    if (/^\d+\./.test(item) && item.includes('*')) continue;
    if (item.startsWith('*.')) {
      result.push(item.slice(1));
    } else {
      result.push(item);
    }
  }
  return [...new Set(result)];
}

function parseWindowsProxyServer(rawServer) {
  const trimmed = String(rawServer ?? '').trim();
  if (!trimmed) return { httpProxy: undefined, httpsProxy: undefined };

  if (trimmed.includes('=')) {
    const map = {};
    for (const part of trimmed.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const scheme = part.slice(0, idx).trim().toLowerCase();
      const addr = part.slice(idx + 1).trim();
      if (addr) map[scheme] = addr;
    }
    const httpRes = map.http ? normalizeProxyUrl(map.http) : { ok: false };
    const httpsRes = map.https ? normalizeProxyUrl(map.https) : { ok: false };
    const httpProxy = httpRes.ok ? httpRes.url : undefined;
    const httpsProxy = httpsRes.ok ? httpsRes.url : httpProxy;
    return { httpProxy, httpsProxy };
  }

  const single = normalizeProxyUrl(trimmed);
  if (!single.ok) return { httpProxy: undefined, httpsProxy: undefined };
  return { httpProxy: single.url, httpsProxy: single.url };
}

export function parseWindowsRegOutput(stdout) {
  let enabled = false;
  let rawProxyServer = '';
  let rawProxyOverride = '';

  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const match = /^\s*(\S+)\s+REG_\w+\s+(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rawVal] = match;
    const keyLower = key.toLowerCase();
    const val = rawVal.trim();
    if (keyLower === 'proxyenable') {
      enabled = /^0x0*1$/i.test(val) || val === '1';
    } else if (keyLower === 'proxyserver') {
      rawProxyServer = val;
    } else if (keyLower === 'proxyoverride') {
      rawProxyOverride = val;
    }
  }

  const { httpProxy, httpsProxy } = parseWindowsProxyServer(rawProxyServer);
  const noProxy = parseProxyOverride(rawProxyOverride);

  return {
    enabled,
    httpProxy,
    httpsProxy,
    noProxy,
    rawProxyServer,
  };
}

function mergeNoProxy(lists) {
  const merged = [];
  const seen = new Set();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const clean = String(item ?? '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(clean);
    }
  }
  return merged;
}

export function toLaunchEnvMap(envObj = {}) {
  const map = new Map();
  for (const [key, val] of Object.entries(envObj)) {
    if (typeof val === 'string' && val.trim() !== '') {
      map.set(key, { value: val });
    }
  }
  return map;
}

export function buildEffectiveProxyEnv(config, systemProxy) {
  if (config.mode === 'off') {
    return {
      active: false,
      source: 'off',
      httpProxy: undefined,
      httpsProxy: undefined,
      noProxy: [],
      env: {},
      signature: 'off',
    };
  }

  if (config.mode === 'manual') {
    const checked = normalizeProxyUrl(config.proxyUrl);
    if (!checked.ok) {
      return {
        active: false,
        source: 'manual-invalid',
        httpProxy: undefined,
        httpsProxy: undefined,
        noProxy: [],
        env: {},
        error: checked.error,
        signature: `manual-invalid:${checked.error}`,
      };
    }
    const noProxy = config.bypassEnabled ? mergeNoProxy([config.noProxy]) : [];
    const env = {
      HTTP_PROXY: checked.url,
      HTTPS_PROXY: checked.url,
      ...(noProxy.length > 0 ? { NO_PROXY: noProxy.join(',') } : {}),
    };
    return {
      active: true,
      source: 'manual',
      httpProxy: checked.url,
      httpsProxy: checked.url,
      noProxy,
      env,
      signature: `manual|${checked.url}|${config.bypassEnabled ? '1' : '0'}|${noProxy.join(',')}`,
    };
  }

  // auto mode
  if (!systemProxy?.enabled || (!systemProxy.httpProxy && !systemProxy.httpsProxy)) {
    return {
      active: false,
      source: 'auto-direct',
      httpProxy: undefined,
      httpsProxy: undefined,
      noProxy: [],
      env: {},
      signature: 'auto-direct',
    };
  }

  const httpProxy = systemProxy.httpProxy;
  const httpsProxy = systemProxy.httpsProxy ?? systemProxy.httpProxy;
  const noProxy = config.bypassEnabled ? mergeNoProxy([systemProxy.noProxy, config.noProxy]) : [];
  const env = {
    ...(httpProxy ? { HTTP_PROXY: httpProxy } : {}),
    ...(httpsProxy ? { HTTPS_PROXY: httpsProxy } : {}),
    ...(noProxy.length > 0 ? { NO_PROXY: noProxy.join(',') } : {}),
  };

  return {
    active: true,
    source: 'auto',
    httpProxy,
    httpsProxy,
    noProxy,
    env,
    signature: `auto|${httpProxy ?? ''}|${httpsProxy ?? ''}|${config.bypassEnabled ? '1' : '0'}|${noProxy.join(',')}`,
  };
}

export function parseProxyCommandArgs(rawInput) {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) return { action: 'status' };

  const parts = trimmed.split(/\s+/);
  const head = parts[0].toLowerCase();

  if (head === 'status') return { action: 'status' };
  if (head === 'sync' || head === 'refresh') return { action: 'sync' };
  if (head === 'auto') return { action: 'mode', mode: 'auto' };
  if (head === 'off' || head === 'disable') return { action: 'mode', mode: 'off' };

  if (head === 'manual') {
    const rawUrl = parts.slice(1).join(' ').trim();
    const checked = normalizeProxyUrl(rawUrl);
    if (!checked.ok) {
      return { action: 'help', error: checked.error };
    }
    return { action: 'manual', proxyUrl: checked.url };
  }

  if (head === 'noproxy' || head === 'bypass') {
    const rest = parts.slice(1).join(' ').trim();
    if (!rest) {
      return {
        action: 'help',
        error: '请指定直连域名列表，例如: /proxy noproxy add example.com 或 noproxy reset / none',
      };
    }
    const sub = parts[1].toLowerCase();
    if (parts.length === 2 && (sub === 'on' || sub === 'enable')) {
      return { action: 'noproxy-toggle', bypassEnabled: true };
    }
    if (parts.length === 2 && (sub === 'off' || sub === 'disable')) {
      return { action: 'noproxy-toggle', bypassEnabled: false };
    }
    if (sub === 'reset' || sub === 'default') {
      return { action: 'noproxy-reset' };
    }
    if (sub === 'add') {
      const addRest = parts.slice(2).join(' ').trim();
      const addList = addRest
        .split(/[,\s]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      if (addList.length === 0) {
        return { action: 'help', error: '请指定要追加的直连域名，例如: /proxy noproxy add example.com' };
      }
      return { action: 'noproxy-add', noProxy: [...new Set(addList)] };
    }
    const list = rest
      .split(/[,\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (list.length === 1 && (list[0].toLowerCase() === 'none' || list[0].toLowerCase() === 'clear')) {
      return { action: 'noproxy', noProxy: [] };
    }
    return { action: 'noproxy', noProxy: [...new Set(list)] };
  }

  if (parts.length === 1 && (trimmed.includes('://') || /^[^:\s]+:\d+$/.test(trimmed))) {
    const checked = normalizeProxyUrl(trimmed);
    if (!checked.ok) {
      return { action: 'help', error: checked.error };
    }
    return { action: 'manual', proxyUrl: checked.url };
  }

  return {
    action: 'help',
    error: `无法解析参数 "${trimmed}"`,
  };
}

export function formatProxyHelp() {
  return [
    '用法 / Usage:',
    '  /proxy                                查看当前代理状态与系统代理检测结果',
    '  /proxy auto                           自动读取 Windows 系统代理并立即同步',
    '  /proxy manual http://127.0.0.1:2080   手动指定代理地址（也可直接 /proxy http://127.0.0.1:2080）',
    '  /proxy sync                           立即重新检测并同步系统代理',
    '  /proxy noproxy on | off               启用或关闭直连白名单（关闭后保留列表，除回环外全走代理）',
    '  /proxy noproxy add example.com        追加直连域名（也支持 noproxy reset 恢复预置 / noproxy none 清空）',
    '  /proxy off                            关闭代理并恢复直连',
  ].join('\n');
}

export function formatProxyStatus(config, state = {}) {
  const { systemProxy, effective, gitSchannelActive } = state;
  const lines = [
    `代理模式: ${config.mode}`,
    `当前生效: ${effective?.active ? `${effective.httpsProxy || effective.httpProxy}（来源: ${effective.source}）` : `直连（${effective?.source ?? 'none'}）`}`,
  ];

  if (effective?.error) {
    lines.push(`配置提示: ${effective.error}`);
  }
  if (systemProxy) {
    const sysDesc = systemProxy.enabled
      ? systemProxy.httpsProxy || systemProxy.httpProxy || systemProxy.rawProxyServer || '已启用但无可用 HTTP/HTTPS 代理'
      : '未启用';
    lines.push(`系统代理检测: ${sysDesc}`);
  }
  lines.push(
    `直连白名单: ${config.bypassEnabled ? '已启用' : '已关闭（除本机回环外全走代理）'} — 已保存域名: ${config.noProxy.length > 0 ? config.noProxy.join(', ') : '无'}`,
  );
  if (config.mode === 'auto') {
    lines.push(
      `自动检测间隔: ${config.pollIntervalSec > 0 ? `每 ${config.pollIntervalSec} 秒` : '已关闭（仅启动和 /proxy sync 检测）'}`,
    );
  }
  lines.push(`Windows Git 证书后端 (schannel): ${gitSchannelActive ? '已启用' : '未启用'}`);
  return lines.join('\n');
}
