import type { AuditEntry } from '../types';

interface Props {
  entries: AuditEntry[];
}

const OP_COLOR: Record<string, string> = {
  CreateKey:   '#a855f7',
  DeleteKey:   '#ff3366',
  RotateKey:   '#00e5ff',
  Encrypt:     '#00ff88',
  Decrypt:     '#00aaff',
  GetKey:      '#5a7a99',
  SetPolicy:   '#ffaa00',
  GetPolicy:   '#5a7a99',
  HAFailover:  '#ff6600',
};

function opColor(op: string): string {
  for (const [k, v] of Object.entries(OP_COLOR)) {
    if (op.includes(k)) return v;
  }
  return '#5a7a99';
}

export function AuditLog({ entries }: Props) {
  return (
    <div className="audit-wrap">
      <div className="panel-header">
        <h2 className="panel-title">Audit Log</h2>
        <span className="panel-sub">{entries.length} entries · newest first</span>
      </div>

      <div className="audit-table-wrap">
        <table className="audit-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Operation</th>
              <th>Key ID</th>
              <th>Actor</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 && (
              <tr><td colSpan={5} className="audit-empty">No audit entries yet.</td></tr>
            )}
            {entries.map(e => (
              <tr key={e.id} className={`audit-row ${e.result}`}>
                <td className="audit-time">{new Date(e.timestamp).toLocaleTimeString()}</td>
                <td>
                  <span className="audit-op" style={{ color: opColor(e.operation) }}>
                    {e.operation}
                  </span>
                </td>
                <td className="audit-keyid">
                  {e.keyId ? `${e.keyId.slice(0,8)}…${e.keyId.slice(-4)}` : '—'}
                </td>
                <td className="audit-actor">{e.actor}</td>
                <td>
                  <span className={`audit-result ${e.result}`}>
                    {e.result === 'success' ? '✓ ok' : '✗ fail'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  .audit-wrap { display: flex; flex-direction: column; gap: 16px; }
  .audit-table-wrap {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 10px; overflow: auto;
  }
  .audit-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .audit-table th {
    text-align: left; padding: 8px 14px;
    font-size: 10px; font-family: var(--mono); color: var(--text-dim);
    border-bottom: 1px solid var(--border); text-transform: uppercase;
    letter-spacing: 0.05em; background: var(--surface2);
  }
  .audit-table td { padding: 8px 14px; border-bottom: 1px solid var(--border); }
  .audit-row:last-child td { border-bottom: none; }
  .audit-row:hover td { background: var(--surface2); }
  .audit-time   { font-family: var(--mono); font-size: 11px; color: var(--text-faint); }
  .audit-op     { font-family: var(--mono); font-weight: 700; }
  .audit-keyid  { font-family: var(--mono); font-size: 11px; color: var(--text-dim); }
  .audit-actor  { font-size: 12px; color: var(--text-dim); }
  .audit-result { font-family: var(--mono); font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 3px; }
  .audit-result.success { background: rgba(0,255,136,0.1); color: var(--green); }
  .audit-result.failure { background: rgba(255,51,102,0.1); color: var(--red); }
  .audit-empty { text-align: center; padding: 40px; color: var(--text-faint); font-style: italic; }
`;
