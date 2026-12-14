import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NO_PROXY,
  buildEffectiveProxyEnv,
  formatProxyStatus,
  normalizeConfig,
  normalizeProxyUrl,
  parseProxyCommandArgs,
  parseWindowsRegOutput,
  toLaunchEnvMap,
} from '../core.js';

test('normalizeConfig pre-populates official DSH direct bypass domains', () => {
  const cfg = normalizeConfig({});
  assert.equal(cfg.mode, 'auto');
  assert.equal(cfg.bypassEnabled, true);
  assert.deepEqual(cfg.noProxy, ['deepseek.com', 'deepseeksvc.com', 'npmmirror.com']);
  assert.equal(cfg.pollIntervalSec, 30);
  assert.equal(cfg.windowsGitSchannel, true);
});

test('normalizeProxyUrl handles http, https, bare host:port, and rejects socks', () => {
  assert.deepEqual(normalizeProxyUrl('http://127.0.0.1:2080'), {
    ok: true,
    url: 'http://127.0.0.1:2080',
  });
  assert.deepEqual(normalizeProxyUrl('127.0.0.1:7890'), {
    ok: true,
    url: 'http://127.0.0.1:7890',
  });
  assert.deepEqual(normalizeProxyUrl('https://proxy.example.com:8443/'), {
    ok: true,
    url: 'https://proxy.example.com:8443',
  });
  assert.equal(normalizeProxyUrl('socks5://127.0.0.1:1080').ok, false);
  assert.equal(normalizeProxyUrl('').ok, false);
});

test('parseWindowsRegOutput parses direct URL, bare host:port, scheme map, and disabled state', () => {
  const direct = parseWindowsRegOutput(`
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http://127.0.0.1:2080
    ProxyOverride    REG_SZ    localhost;127.*;[::1];127.0.0.1;<local>;*.corp.internal
  `);
  assert.equal(direct.enabled, true);
  assert.equal(direct.httpProxy, 'http://127.0.0.1:2080');
  assert.equal(direct.httpsProxy, 'http://127.0.0.1:2080');
  assert.deepEqual(direct.noProxy, ['localhost', '[::1]', '127.0.0.1', '.corp.internal']);

  const mapped = parseWindowsRegOutput(`
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7891;socks=127.0.0.1:7892
  `);
  assert.equal(mapped.enabled, true);
  assert.equal(mapped.httpProxy, 'http://127.0.0.1:7890');
  assert.equal(mapped.httpsProxy, 'http://127.0.0.1:7891');

  const disabled = parseWindowsRegOutput(`
    ProxyEnable    REG_DWORD    0x0
    ProxyServer    REG_SZ    http://127.0.0.1:2080
  `);
  assert.equal(disabled.enabled, false);
});

test('buildEffectiveProxyEnv resolves auto, manual, and off modes cleanly', () => {
  const cfg = normalizeConfig({});
  const sys = parseWindowsRegOutput(`
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http://127.0.0.1:2080
    ProxyOverride    REG_SZ    localhost;deepseek.com;<local>
  `);

  const autoActive = buildEffectiveProxyEnv(cfg, sys);
  assert.equal(autoActive.active, true);
  assert.equal(autoActive.source, 'auto');
  assert.equal(autoActive.env.HTTP_PROXY, 'http://127.0.0.1:2080');
  assert.equal(autoActive.env.HTTPS_PROXY, 'http://127.0.0.1:2080');
  assert.deepEqual(autoActive.noProxy, ['localhost', 'deepseek.com', 'deepseeksvc.com', 'npmmirror.com']);

  const autoDirect = buildEffectiveProxyEnv(cfg, { enabled: false, noProxy: [] });
  assert.equal(autoDirect.active, false);
  assert.equal(autoDirect.source, 'auto-direct');

  const manualOk = buildEffectiveProxyEnv(
    normalizeConfig({ mode: 'manual', proxyUrl: '127.0.0.1:7890' }),
    sys,
  );
  assert.equal(manualOk.active, true);
  assert.equal(manualOk.env.HTTPS_PROXY, 'http://127.0.0.1:7890');
  assert.equal(manualOk.env.NO_PROXY, DEFAULT_NO_PROXY.join(','));

  const autoBypassOff = buildEffectiveProxyEnv(normalizeConfig({ bypassEnabled: false }), sys);
  assert.equal(autoBypassOff.active, true);
  assert.deepEqual(autoBypassOff.noProxy, []);
  assert.equal(autoBypassOff.env.NO_PROXY, undefined);

  const manualBypassOff = buildEffectiveProxyEnv(
    normalizeConfig({ mode: 'manual', proxyUrl: '127.0.0.1:7890', bypassEnabled: false }),
    sys,
  );
  assert.equal(manualBypassOff.active, true);
  assert.equal(manualBypassOff.env.NO_PROXY, undefined);

  const offState = buildEffectiveProxyEnv(normalizeConfig({ mode: 'off' }), sys);
  assert.equal(offState.active, false);
  assert.equal(offState.source, 'off');

  const envMap = toLaunchEnvMap(autoActive.env);
  assert.ok(envMap instanceof Map);
  assert.equal(envMap.get('HTTPS_PROXY')?.value, 'http://127.0.0.1:2080');
  assert.equal(toLaunchEnvMap({}).size, 0);
});

test('parseProxyCommandArgs parses all supported subcommands', () => {
  assert.deepEqual(parseProxyCommandArgs(''), { action: 'status' });
  assert.deepEqual(parseProxyCommandArgs('sync'), { action: 'sync' });
  assert.deepEqual(parseProxyCommandArgs('auto'), { action: 'mode', mode: 'auto' });
  assert.deepEqual(parseProxyCommandArgs('off'), { action: 'mode', mode: 'off' });
  assert.deepEqual(parseProxyCommandArgs('manual 127.0.0.1:2080'), {
    action: 'manual',
    proxyUrl: 'http://127.0.0.1:2080',
  });
  assert.deepEqual(parseProxyCommandArgs('http://127.0.0.1:2080'), {
    action: 'manual',
    proxyUrl: 'http://127.0.0.1:2080',
  });
  assert.deepEqual(parseProxyCommandArgs('noproxy on'), {
    action: 'noproxy-toggle',
    bypassEnabled: true,
  });
  assert.deepEqual(parseProxyCommandArgs('noproxy off'), {
    action: 'noproxy-toggle',
    bypassEnabled: false,
  });
  assert.deepEqual(parseProxyCommandArgs('bypass off'), {
    action: 'noproxy-toggle',
    bypassEnabled: false,
  });
  assert.deepEqual(parseProxyCommandArgs('noproxy add example.com,foo.cn'), {
    action: 'noproxy-add',
    noProxy: ['example.com', 'foo.cn'],
  });
  assert.deepEqual(parseProxyCommandArgs('noproxy reset'), { action: 'noproxy-reset' });
  assert.deepEqual(parseProxyCommandArgs('noproxy none'), { action: 'noproxy', noProxy: [] });
  assert.equal(parseProxyCommandArgs('socks5://127.0.0.1:1080').action, 'help');
});

test('formatProxyStatus outputs clear summary', () => {
  const cfg = normalizeConfig({});
  const sys = { enabled: true, httpProxy: 'http://127.0.0.1:2080', httpsProxy: 'http://127.0.0.1:2080', noProxy: [] };
  const effective = buildEffectiveProxyEnv(cfg, sys);
  const text = formatProxyStatus(cfg, { systemProxy: sys, effective, gitSchannelActive: true });
  assert.match(text, /http:\/\/127\.0\.0\.1:2080/);
  assert.match(text, /deepseek\.com/);
  assert.match(text, /schannel/);
});
