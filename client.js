/**
 * `@local/dsh-audit` — client half.
 *
 * Two jobs:
 * 1. Give the `/audit` slash-menu row the same native face as the built-ins.
 * 2. Add an "Audit" conversation view inside the session: live wave progress,
 *    critic/breaker findings, and a stop control, polled from the host's
 *    `/audit/status` route.
 */

window.__ModuleLoader__.load({
  id: 'dsh-audit',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'auditFace';
    const WRAP = Symbol.for('dsh-audit/candidates');

    const COPY = {
      en: { label: 'Audit', view: 'Audit' },
      zh: { label: '审计', view: '审计' },
    };

    let Icon;
    try {
      Icon = require('@deepseek-ai/dsh-client-ui-primitives')?.IconInspectOutlineRegular;
    } catch {
      Icon = undefined;
    }

    function FallbackIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 14;
      return h(
        'svg',
        {
          xmlns: 'http://www.w3.org/2000/svg',
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('circle', { cx: 7, cy: 7, r: 4.5 }),
        h('path', { d: 'M10.3 10.3 14 14' }),
        h('path', { d: 'm5 7.2 1.4 1.4L9.2 5.8' }),
      );
    }

    const AuditIcon = typeof Icon === 'function' ? Icon : FallbackIcon;

    const severityColor = {
      BLOCKER: '#ef4444',
      MAJOR: '#f59e0b',
      MINOR: '#38bdf8',
      NIT: '#94a3b8',
    };

    function formatDuration(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return '0s';
      const seconds = Math.round(ms / 1000);
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor((seconds % 3600) / 60);
      const rest = seconds % 60;
      if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
      if (minutes > 0) return `${minutes}m ${String(rest).padStart(2, '0')}s`;
      return `${rest}s`;
    }

    function Badge({ severity }) {
      return h(
        'span',
        {
          style: {
            display: 'inline-block',
            padding: '1px 6px',
            borderRadius: 6,
            fontSize: 10,
            fontWeight: 600,
            letterSpacing: 0.3,
            color: severityColor[severity] ?? 'var(--dsw-alias-label-secondary)',
            background: `${severityColor[severity] ?? '#94a3b8'}1f`,
            border: `1px solid ${severityColor[severity] ?? '#94a3b8'}44`,
          },
        },
        severity,
      );
    }

    function Stat({ label, value, color }) {
      return h(
        'div',
        {
          style: {
            flex: '1 1 0',
            minWidth: 70,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--dsw-alias-bg-layer-1)',
            border: '1px solid var(--dsw-alias-border-l1)',
          },
        },
        h('div', { style: { fontSize: 10, color: 'var(--dsw-alias-label-tertiary)', textTransform: 'uppercase', letterSpacing: 0.4 } }, label),
        h('div', { style: { fontSize: 16, fontWeight: 600, marginTop: 2, color: color ?? 'var(--dsw-alias-label-primary)' } }, value),
      );
    }

    function Findings({ findings }) {
      if (!Array.isArray(findings) || findings.length === 0) {
        return h('div', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 } }, 'No findings recorded.');
      }
      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        findings.slice(0, 14).map((finding, index) =>
          h(
            'div',
            {
              key: `${finding.id}-${index}`,
              style: {
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
                padding: '7px 9px',
                borderRadius: 8,
                background: 'var(--dsw-alias-bg-layer-1)',
                border: '1px solid var(--dsw-alias-border-l1)',
              },
            },
            h(Badge, { severity: finding.severity }),
            h(
              'div',
              { style: { minWidth: 0, flex: 1 } },
              h('div', { style: { fontSize: 12, fontWeight: 550, lineHeight: 1.35 } }, finding.title),
              h(
                'div',
                { style: { fontSize: 10.5, color: 'var(--dsw-alias-label-tertiary)', marginTop: 2, wordBreak: 'break-word' } },
                `${finding.family} · ${finding.id} · ${finding.location || ''}`,
              ),
            ),
          ),
        ),
        findings.length > 14
          ? h('div', { style: { fontSize: 10.5, color: 'var(--dsw-alias-label-tertiary)' } }, `+${findings.length - 14} more in the report`)
          : null,
      );
    }

    function AuditView(props) {
      const sessionId = props.sessionId;
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [busy, setBusy] = React.useState(false);

      React.useEffect(() => {
        let alive = true;
        const load = async () => {
          try {
            const response = await fetch(`/audit/status?session=${encodeURIComponent(sessionId)}`, { cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const payload = await response.json();
            if (alive) {
              setData(payload);
              setError(null);
            }
          } catch (cause) {
            if (alive) setError(cause instanceof Error ? cause.message : String(cause));
          }
        };
        void load();
        const timer = setInterval(load, 2000);
        return () => {
          alive = false;
          clearInterval(timer);
        };
      }, [sessionId]);

      const stop = async () => {
        setBusy(true);
        try {
          await fetch('/audit/stop', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ session: sessionId }),
          });
        } catch {
          // the poll will show the next state
        } finally {
          setBusy(false);
        }
      };

      const running = data?.running === true;
      const counts = (running ? data?.counts : data?.last?.counts) ?? { BLOCKER: 0, MAJOR: 0, MINOR: 0, NIT: 0 };
      const findings = (running ? data?.findings : data?.last?.findings) ?? [];
      const reportDir = running ? data?.reportDir : data?.last?.reportDir;
      const wave = running ? data?.wave : data?.last?.waves;
      const hasLimit = typeof data?.remainingMs === 'number';
      const totalMs = Math.max(1, (data?.elapsedMs ?? 0) + (data?.remainingMs ?? 0));

      return h(
        'div',
        {
          style: {
            height: '100%',
            overflow: 'auto',
            padding: '14px 16px 22px',
            background: 'var(--dsw-alias-bg-layer-0)',
            color: 'var(--dsw-alias-label-primary)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            fontSize: 12,
          },
        },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h(AuditIcon, { size: 16 }),
          h('div', { style: { fontSize: 13, fontWeight: 600 } }, 'Audit'),
          h(
            'span',
            {
              style: {
                marginLeft: 'auto',
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: 10.5,
                fontWeight: 600,
                color: running ? '#22c55e' : 'var(--dsw-alias-label-tertiary)',
                background: running ? '#22c55e22' : 'var(--dsw-alias-bg-layer-1)',
                border: `1px solid ${running ? '#22c55e55' : 'var(--dsw-alias-border-l1)'}`,
              },
            },
            running ? 'Running' : 'Idle',
          ),
          running
            ? h(
                'button',
                {
                  type: 'button',
                  onClick: stop,
                  disabled: busy,
                  style: {
                    padding: '3px 9px',
                    borderRadius: 6,
                    fontSize: 11,
                    cursor: busy ? 'default' : 'pointer',
                    color: 'var(--dsw-alias-label-primary)',
                    background: 'var(--dsw-alias-bg-layer-1)',
                    border: '1px solid var(--dsw-alias-border-l1)',
                  },
                },
                busy ? 'Stopping…' : 'Stop',
              )
            : null,
        ),
        error !== null
          ? h(
              'div',
              { style: { padding: '7px 9px', borderRadius: 8, fontSize: 11, color: '#f59e0b', background: '#f59e0b18', border: '1px solid #f59e0b44' } },
              `Status unavailable: ${error}`,
            )
          : null,
        running
          ? h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
              h(
                'div',
                {
                  style: {
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    color: 'var(--dsw-alias-label-tertiary)',
                  },
                },
                h('span', null, `Wave ${wave} · ${data.phase}`),
                h('span', null, `${formatDuration(data.elapsedMs)} elapsed · ${hasLimit ? `${formatDuration(data.remainingMs)} left` : 'no time limit'}`),
              ),
              hasLimit
                ? h(
                    'div',
                    { style: { height: 5, borderRadius: 999, background: 'var(--dsw-alias-bg-layer-1)', overflow: 'hidden' } },
                    h('div', {
                      style: {
                        height: '100%',
                        width: `${Math.min(100, ((data.elapsedMs ?? 0) / totalMs) * 100)}%`,
                        background: 'var(--dsw-alias-state-business-primary, #3b82f6)',
                        transition: 'width .3s ease',
                      },
                    }),
                  )
                : null,
              h(
                'div',
                { style: { display: 'flex', gap: 8 } },
                h(Stat, { label: 'Reviewers', value: `${data.inFlight} / ${data.started}` }),
                h(Stat, { label: 'Retries', value: data.revivals }),
                h(Stat, { label: 'Concurrency', value: `${data.concurrency}` }),
              ),
              h(
                'div',
                { style: { display: 'flex', gap: 8 } },
                h(Stat, { label: 'Blocker', value: counts.BLOCKER, color: severityColor.BLOCKER }),
                h(Stat, { label: 'Major', value: counts.MAJOR, color: severityColor.MAJOR }),
                h(Stat, { label: 'Minor', value: counts.MINOR, color: severityColor.MINOR }),
                h(Stat, { label: 'Nit', value: counts.NIT, color: severityColor.NIT }),
              ),
              h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' } }, `Roster: ${data.critics} critics + ${data.breakers} breakers`),
            )
          : data?.last
            ? h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                h(
                  'div',
                  { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' } },
                  `Last run: ${data.last.reason}${data.last.detail ? ` (${data.last.detail})` : ''} · ${data.last.waves} wave(s) · ${data.last.started} reviewer starts · ${data.last.revivals} same-child retries`,
                ),
                h(
                  'div',
                  { style: { display: 'flex', gap: 8 } },
                  h(Stat, { label: 'Blocker', value: counts.BLOCKER, color: severityColor.BLOCKER }),
                  h(Stat, { label: 'Major', value: counts.MAJOR, color: severityColor.MAJOR }),
                  h(Stat, { label: 'Minor', value: counts.MINOR, color: severityColor.MINOR }),
                  h(Stat, { label: 'Nit', value: counts.NIT, color: severityColor.NIT }),
                ),
              )
            : h(
                'div',
                { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, lineHeight: 1.5 } },
                'No audit has run in this session. Run ',
                h('code', null, '/audit 30m'),
                ' in the composer to start 50 critics and 50 breakers.',
              ),
        h('div', { style: { fontSize: 11, fontWeight: 600, letterSpacing: 0.3, color: 'var(--dsw-alias-label-secondary)' } }, 'Findings'),
        h(Findings, { findings }),
        reportDir
          ? h(
              'div',
              { style: { marginTop: 4, fontSize: 10.5, color: 'var(--dsw-alias-label-tertiary)', wordBreak: 'break-all' } },
              `Report: ${reportDir}`,
            )
          : null,
      );
    }

    return {
      inject: ['locale', 'commandUi', 'slots'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, 'en', COPY.en), 'audit: en copy');
        ctx.effect(() => ctx.locale.register(NS, 'zh', COPY.zh), 'audit: zh copy');
        const t = ctx.locale.bind(NS);

        const commandUi = ctx.commandUi;
        if (typeof commandUi?.candidates === 'function' && commandUi[WRAP] !== true) {
          const original = commandUi.candidates.bind(commandUi);
          const wrapped = async (session, req) => {
            const rows = await original(session, req);
            if (!Array.isArray(rows)) return rows;
            return rows.map((row) =>
              row !== null && typeof row === 'object' && row.name === 'audit'
                ? { ...row, label: t('label'), icon: AuditIcon }
                : row,
            );
          };
          commandUi[WRAP] = true;
          commandUi.candidates = wrapped;
          ctx.effect(
            () => () => {
              if (commandUi.candidates !== wrapped) return;
              delete commandUi.candidates;
              delete commandUi[WRAP];
            },
            'audit: restore command candidates',
          );
        }

        ctx.slots.inject('conversation.view', () =>
          ctx.slots.register(
            {
              name: 'conversation.view',
              id: 'audit',
              order: 20,
              locale: NS,
              label: () => t('view'),
              inject: (sessionId) => ({ sessionId }),
            },
            AuditView,
          ),
        );
      },
    };
  },
});
