window.__ModuleLoader__.load({
  id: '@mxh110708/dsh-system-proxy',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const DEFAULT_NO_PROXY = ['deepseek.com', 'deepseeksvc.com', 'npmmirror.com'];

    function parseList(text) {
      const seen = new Set();
      const out = [];
      for (const part of String(text || '').split(/[\r\n,;\s]+/)) {
        const item = part.trim();
        if (!item) continue;
        const k = item.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(item);
      }
      return out;
    }

    function ToggleSwitch({ checked, disabled, onChange, label }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': label,
          disabled,
          onClick: () => !disabled && onChange(!checked),
          style: {
            width: 38,
            height: 22,
            borderRadius: 999,
            border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,0.16))',
            background: checked ? '#22c55e' : 'rgba(255,255,255,0.12)',
            position: 'relative',
            cursor: disabled ? 'not-allowed' : 'pointer',
            opacity: disabled ? 0.5 : 1,
            padding: 0,
            transition: 'background 0.15s ease',
            flexShrink: 0,
          },
        },
        h('span', {
          style: {
            position: 'absolute',
            top: 2,
            left: checked ? 18 : 2,
            width: 16,
            height: 16,
            borderRadius: '50%',
            background: '#ffffff',
            transition: 'left 0.15s ease',
          },
        }),
      );
    }

    function ProxyConfigPanel({ form }) {
      const subscribe = React.useCallback((cb) => form.subscribe(cb), [form]);
      const getSnapshot = React.useCallback(() => form.getSnapshot(), [form]);
      const snap = React.useSyncExternalStore(subscribe, getSnapshot);

      const val = snap.value || {};
      const [mode, setMode] = React.useState(val.mode || 'auto');
      const [proxyUrl, setProxyUrl] = React.useState(val.proxyUrl || '');
      const [bypassEnabled, setBypassEnabled] = React.useState(val.bypassEnabled !== false);
      const [noProxyText, setNoProxyText] = React.useState(
        Array.isArray(val.noProxy) ? val.noProxy.join('\n') : DEFAULT_NO_PROXY.join('\n'),
      );
      const [pollText, setPollText] = React.useState(String(val.pollIntervalSec ?? 30));
      const [gitSchannel, setGitSchannel] = React.useState(val.windowsGitSchannel !== false);
      const [saving, setSaving] = React.useState(false);
      const [notice, setNotice] = React.useState(null);

      React.useEffect(() => {
        if (snap.status !== 'ready' || !snap.value) return;
        setMode(snap.value.mode || 'auto');
        setProxyUrl(snap.value.proxyUrl || '');
        setBypassEnabled(snap.value.bypassEnabled !== false);
        setNoProxyText(
          Array.isArray(snap.value.noProxy)
            ? snap.value.noProxy.join('\n')
            : DEFAULT_NO_PROXY.join('\n'),
        );
        setPollText(String(snap.value.pollIntervalSec ?? 30));
        setGitSchannel(snap.value.windowsGitSchannel !== false);
      }, [snap.status, snap.revision]);

      const writable = snap.status === 'ready' && snap.writable && !saving;

      const handleSave = async () => {
        setNotice(null);
        const trimmedUrl = proxyUrl.trim();
        if (mode === 'manual') {
          if (!trimmedUrl) {
            setNotice({ tone: 'error', text: '手动模式下请填写代理地址（例如 http://127.0.0.1:2080）' });
            return;
          }
          const normalized = trimmedUrl.includes('://') ? trimmedUrl : `http://${trimmedUrl}`;
          try {
            const u = new URL(normalized);
            if (u.protocol !== 'http:' && u.protocol !== 'https:') {
              setNotice({ tone: 'error', text: '仅支持 http:// 或 https:// 协议代理' });
              return;
            }
          } catch {
            setNotice({ tone: 'error', text: '代理地址格式无效，请检查后重试' });
            return;
          }
        }
        const pollNum = Number(pollText.trim());
        if (!Number.isInteger(pollNum) || pollNum < 0 || pollNum > 3600) {
          setNotice({ tone: 'error', text: '检测间隔必须为 0 ~ 3600 之间的整数秒' });
          return;
        }
        const noProxyList = parseList(noProxyText);
        setSaving(true);
        try {
          const ok = await form.mutate([
            { op: 'set', path: ['mode'], value: mode },
            { op: 'set', path: ['proxyUrl'], value: trimmedUrl },
            { op: 'set', path: ['bypassEnabled'], value: bypassEnabled },
            { op: 'set', path: ['noProxy'], value: noProxyList },
            { op: 'set', path: ['pollIntervalSec'], value: pollNum },
            { op: 'set', path: ['windowsGitSchannel'], value: gitSchannel },
          ]);
          setNotice(
            ok
              ? { tone: 'success', text: '已保存并立即生效' }
              : { tone: 'error', text: '保存被拒绝，请检查配置值或稍后重试' },
          );
        } catch (err) {
          setNotice({ tone: 'error', text: `保存失败: ${err?.message || String(err)}` });
        } finally {
          setSaving(false);
        }
      };

      const cardStyle = {
        border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,0.12))',
        borderRadius: 12,
        padding: 18,
        background: 'var(--dsw-alias-bg-surface, rgba(255,255,255,0.03))',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
      };
      const rowStyle = {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 16,
      };
      const labelStyle = { fontSize: 13, fontWeight: 500, color: 'var(--dsw-alias-label-primary, #f1f5f9)' };
      const hintStyle = { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #94a3b8)', marginTop: 3 };
      const inputStyle = {
        width: '100%',
        boxSizing: 'border-box',
        padding: '8px 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,0.16))',
        background: 'var(--dsw-alias-bg-base, rgba(0,0,0,0.22))',
        color: 'var(--dsw-alias-label-primary, #f1f5f9)',
        fontSize: 13,
        fontFamily: 'inherit',
      };
      const chipBtn = (active) => ({
        padding: '6px 12px',
        borderRadius: 8,
        border: active
          ? '1px solid #38bdf8'
          : '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,0.16))',
        background: active ? 'rgba(56,189,248,0.18)' : 'transparent',
        color: active ? '#e0f2fe' : 'var(--dsw-alias-label-primary, #e2e8f0)',
        fontSize: 12,
        cursor: writable ? 'pointer' : 'not-allowed',
      });

      if (snap.status === 'loading') {
        return h('div', { style: cardStyle }, h('div', { style: hintStyle }, '正在加载代理配置…'));
      }
      if (snap.status === 'unavailable') {
        return h(
          'div',
          { style: cardStyle },
          h('div', { style: hintStyle }, '插件当前未启用或未加载，启用后即可在此可视化配置代理与白名单。'),
        );
      }

      return h(
        'div',
        { style: cardStyle },
        h(
          'div',
          { style: { fontSize: 15, fontWeight: 600, color: 'var(--dsw-alias-label-primary, #f8fafc)' } },
          '代理与直连白名单配置',
        ),
        // Mode selector
        h(
          'div',
          null,
          h('div', { style: labelStyle }, '代理模式'),
          h('div', { style: hintStyle }, 'auto 自动读取 Windows 系统代理；manual 使用下方自定义地址；off 恢复直连。'),
          h(
            'div',
            { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
            [
              ['auto', '自动跟随系统代理 (auto)'],
              ['manual', '手动指定地址 (manual)'],
              ['off', '关闭代理 (off)'],
            ].map(([m, text]) =>
              h(
                'button',
                {
                  key: m,
                  type: 'button',
                  disabled: !writable,
                  style: chipBtn(mode === m),
                  onClick: () => setMode(m),
                },
                text,
              ),
            ),
          ),
        ),
        // Manual proxy URL
        h(
          'div',
          null,
          h('div', { style: labelStyle }, '手动代理地址（manual 模式生效）'),
          h('div', { style: hintStyle }, '支持 http://127.0.0.1:2080 或直接填 127.0.0.1:2080。'),
          h('input', {
            type: 'text',
            value: proxyUrl,
            disabled: !writable,
            placeholder: 'http://127.0.0.1:2080',
            onChange: (e) => setProxyUrl(e.target.value),
            style: { ...inputStyle, marginTop: 6 },
          }),
        ),
        // Bypass whitelist toggle
        h(
          'div',
          { style: rowStyle },
          h(
            'div',
            null,
            h('div', { style: labelStyle }, '启用直连白名单'),
            h('div', { style: hintStyle }, '开启时白名单内域名直连；关闭后除本机回环外全部走代理（域名列表会保留）。'),
          ),
          h(ToggleSwitch, {
            checked: bypassEnabled,
            disabled: !writable,
            label: '启用直连白名单',
            onChange: setBypassEnabled,
          }),
        ),
        // NoProxy list
        h(
          'div',
          { style: { opacity: bypassEnabled ? 1 : 0.55 } },
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
            h('div', { style: labelStyle }, '直连白名单域名（每行或逗号分隔，自动匹配子域名）'),
            h(
              'div',
              { style: { display: 'flex', gap: 6 } },
              h(
                'button',
                {
                  type: 'button',
                  disabled: !writable,
                  style: chipBtn(false),
                  onClick: () => {
                    setBypassEnabled(true);
                    setNoProxyText(DEFAULT_NO_PROXY.join('\n'));
                  },
                },
                '恢复预置',
              ),
              h(
                'button',
                {
                  type: 'button',
                  disabled: !writable,
                  style: chipBtn(false),
                  onClick: () => setNoProxyText(''),
                },
                '清空',
              ),
            ),
          ),
          h('textarea', {
            rows: 4,
            value: noProxyText,
            disabled: !writable,
            placeholder: 'deepseek.com\ndeepseeksvc.com\nnpmmirror.com',
            onChange: (e) => setNoProxyText(e.target.value),
            style: { ...inputStyle, marginTop: 6, resize: 'vertical', lineHeight: 1.5 },
          }),
        ),
        // Poll interval
        h(
          'div',
          { style: rowStyle },
          h(
            'div',
            null,
            h('div', { style: labelStyle }, '系统代理检测间隔（秒）'),
            h('div', { style: hintStyle }, 'auto 模式下定时检查系统代理开关/端口变化；填 0 表示仅启动和 /proxy sync 检测。'),
          ),
          h('input', {
            type: 'number',
            min: 0,
            max: 3600,
            value: pollText,
            disabled: !writable,
            onChange: (e) => setPollText(e.target.value),
            style: { ...inputStyle, width: 100, textAlign: 'right' },
          }),
        ),
        // Windows Git schannel
        h(
          'div',
          { style: rowStyle },
          h(
            'div',
            null,
            h('div', { style: labelStyle }, 'Windows Git 原生证书 (schannel)'),
            h('div', { style: hintStyle }, '走代理时自动设置 GIT_SSL_BACKEND=schannel，避免 Git 报 OpenSSL 证书错。'),
          ),
          h(ToggleSwitch, {
            checked: gitSchannel,
            disabled: !writable,
            label: 'Windows Git 原生证书',
            onChange: setGitSchannel,
          }),
        ),
        // Footer actions
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingTop: 4 } },
          h(
            'div',
            {
              style: {
                fontSize: 12,
                color: notice
                  ? notice.tone === 'error'
                    ? '#f87171'
                    : '#4ade80'
                  : 'var(--dsw-alias-label-secondary, #94a3b8)',
              },
            },
            notice ? notice.text : '修改后点击右侧按钮保存，无需重启 DSH 即可实时生效。',
          ),
          h(
            'button',
            {
              type: 'button',
              disabled: !writable,
              onClick: handleSave,
              style: {
                padding: '8px 16px',
                borderRadius: 8,
                border: 'none',
                background: writable ? '#38bdf8' : 'rgba(148,163,184,0.3)',
                color: '#0b1220',
                fontWeight: 600,
                fontSize: 13,
                cursor: writable ? 'pointer' : 'not-allowed',
              },
            },
            saving ? '保存中…' : '保存并立即生效',
          ),
        ),
      );
    }

    return {
      inject: ['slots', 'configForms'],
      apply(ctx) {
        const form = ctx.configForms.get('system-proxy');
        ctx.slots.inject('plugins.bundle.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.bundle.config',
              key: '@mxh110708/dsh-system-proxy',
              id: 'system-proxy-config',
              inject: () => ({ form }),
            },
            ProxyConfigPanel,
          ),
        );
      },
    };
  },
});
