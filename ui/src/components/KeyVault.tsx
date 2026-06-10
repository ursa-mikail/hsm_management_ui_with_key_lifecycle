import type { KeyRecord, StateMachineDef } from '../types';
import { smColor, smIsTerminal, smState, KEY_ALGORITHM_SPECS } from '../types';
import { Trash2, ChevronRight, Tag } from 'lucide-react';

interface Props {
  keys:       KeyRecord[];
  sm:         StateMachineDef;
  onSelect:   (k: KeyRecord) => void;
  onDelete:   (keyId: string) => void;
  setCommand: (cmd: string) => void;
}

const CAT: Record<string, string> = {
  'symmetric':'SYM','asymmetric-sign':'SIGN','asymmetric-enc':'ENC','mac':'MAC','kdf':'KDF',
};

export function KeyVault({ keys, sm, onSelect, onDelete, setCommand }: Props) {
  function handleDelete(k: KeyRecord) {
    if (!window.confirm(`Delete key "${k.label || k.keyId.slice(0, 8)}"?\nThis is IRREVERSIBLE.`)) return;
    onDelete(k.keyId);
    setCommand(`grpcurl -plaintext -H 'user: admin' -d '{"keyId":"${k.keyId}"}' localhost:9090 kms.v1.KeyManagementService/DeleteKey`);
  }

  return (
    <div className="vault-wrap">
      <div className="vault-header">
        <h2 className="panel-title">Key Vault</h2>
        <span className="panel-sub">{keys.length} keys · click a key to manage lifecycle</span>
      </div>

      {keys.length === 0 && (
        <div className="vault-empty">No keys in vault. Click "New Key" to create one.</div>
      )}

      <div className="key-grid">
        {keys.map(k => {
          const spec      = KEY_ALGORITHM_SPECS.find(s => s.algorithm === k.algorithm);
          const stateCol  = smColor(sm, k.lifecycleState);
          const isTerminal= smIsTerminal(sm, k.lifecycleState);
          const stateLabel= smState(sm, k.lifecycleState)?.label ?? k.lifecycleState;
          const expiring  = k.expiresAt && new Date(k.expiresAt).getTime() - Date.now() < 86400000 * 30;

          return (
            <div key={k.keyId}
              className={`key-card ${isTerminal ? 'terminal' : ''}`}
              style={{ '--sc': stateCol } as React.CSSProperties}>

              <div className="kc-header">
                <span className="kc-state"
                  style={{ background: stateCol + '22', borderColor: stateCol, color: stateCol }}>
                  {stateLabel.toUpperCase()}
                </span>
                <span className="kc-algo">
                  {spec && <span className="kc-cat">{CAT[spec.category] ?? spec.category}</span>}
                  {k.algorithm}
                </span>
              </div>

              <div className="kc-name">{k.label || k.keyId.slice(0, 12) + '…'}</div>
              <div className="kc-id">{k.keyId.slice(0, 8)}…{k.keyId.slice(-4)}</div>
              {k.description && <div className="kc-desc">{k.description}</div>}

              <div className="kc-badges">
                {spec && <span className={`nist-b nist-${spec.nistLevel}`}>NIST {spec.nistLevel}</span>}
                {spec?.quantum === 'safe'       && <span className="pq-safe">PQ✓</span>}
                {spec?.quantum === 'vulnerable' && <span className="pq-vuln">PQ✗</span>}
                {expiring  && <span className="badge-warn">⚠ Expiring</span>}
                {isTerminal && <span className="badge-term">⊗ Terminal</span>}
                <span className={`badge-ha ${k.haNode}`}>
                  {k.haNode === 'both' ? '⟷ HA' : k.haNode}
                </span>
              </div>

              {k.tags && Object.keys(k.tags).length > 0 && (
                <div className="kc-tags">
                  <Tag size={10} />
                  {Object.entries(k.tags).slice(0, 3).map(([kk, v]) => (
                    <span key={kk} className="tag-pill">{kk}={v}</span>
                  ))}
                </div>
              )}

              <div className="kc-dates">
                <span>Created {new Date(k.createdAt).toLocaleDateString()}</span>
                {k.expiresAt && <span>Exp {new Date(k.expiresAt).toLocaleDateString()}</span>}
              </div>

              <div className="kc-actions">
                <button className="kc-btn primary" onClick={() => onSelect(k)}>
                  Manage <ChevronRight size={13} />
                </button>
                {k.rotatedFrom && (
                  <span className="kc-rotated">⟳ …{k.rotatedFrom.slice(-6)}</span>
                )}
                {!isTerminal && (
                  <button className="kc-btn danger" onClick={() => handleDelete(k)}>
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  .vault-wrap   { display:flex; flex-direction:column; gap:16px; }
  .vault-header { display:flex; align-items:baseline; gap:14px; }
  .panel-title  { font-size:22px; font-weight:800; color:#fff; }
  .panel-sub    { font-size:12px; color:var(--text-dim); font-family:var(--mono); }
  .vault-empty  { padding:40px; text-align:center; color:var(--text-dim); font-size:14px; border:1px dashed var(--border2); border-radius:8px; }

  .key-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(275px,1fr)); gap:12px; }

  .key-card {
    background:var(--surface); border:1px solid var(--border); border-radius:10px; padding:14px;
    display:flex; flex-direction:column; gap:8px;
    border-left:3px solid var(--sc, var(--border));
    transition:border-color 0.2s, transform 0.15s;
  }
  .key-card:hover   { border-color:var(--border2); transform:translateY(-1px); }
  .key-card.terminal{ opacity:0.6; }

  .kc-header { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; }
  .kc-state  { font-size:10px; font-weight:700; font-family:var(--mono); padding:2px 8px; border-radius:4px; border:1px solid; letter-spacing:.05em; }
  .kc-algo   { display:flex; align-items:center; gap:5px; font-size:11px; color:var(--text-dim); font-family:var(--mono); }
  .kc-cat    { font-size:9px; padding:1px 5px; border-radius:3px; background:var(--surface3); color:var(--accent); }

  .kc-name { font-size:15px; font-weight:700; color:#fff; }
  .kc-id   { font-size:10px; color:var(--text-faint); font-family:var(--mono); }
  .kc-desc { font-size:12px; color:var(--text-dim); }

  .kc-badges { display:flex; flex-wrap:wrap; gap:4px; }
  .nist-b    { font-size:9px; font-weight:700; padding:2px 6px; border-radius:3px; font-family:var(--mono); }
  .nist-L1{background:#ff336622;color:#ff3366} .nist-L2{background:#ff660022;color:#ff6600}
  .nist-L3{background:#ffaa0022;color:#ffaa00} .nist-L4{background:#00aaff22;color:#00aaff}
  .nist-L5{background:#00ff8822;color:#00ff88}
  .pq-safe    { font-size:9px; font-weight:700; padding:2px 6px; border-radius:3px; background:#00ff8815; color:#00ff88; font-family:var(--mono); }
  .pq-vuln    { font-size:9px; font-weight:700; padding:2px 6px; border-radius:3px; background:#ffaa0015; color:#ffaa00; font-family:var(--mono); }
  .badge-warn { font-size:9px; font-weight:700; padding:2px 6px; border-radius:3px; background:#ff330015; color:#ff3366; font-family:var(--mono); }
  .badge-term { font-size:9px; font-weight:700; padding:2px 6px; border-radius:3px; background:rgba(255,51,102,0.1); color:var(--red); font-family:var(--mono); border:1px solid rgba(255,51,102,0.2); }
  .badge-ha   { font-size:9px; padding:2px 6px; border-radius:3px; background:var(--surface3); color:var(--text-dim); font-family:var(--mono); }
  .badge-ha.both { color:var(--green); background:#00ff8811; }

  .kc-tags  { display:flex; align-items:center; gap:4px; flex-wrap:wrap; }
  .tag-pill { font-size:9px; padding:1px 5px; border-radius:3px; background:var(--surface3); color:var(--text-dim); font-family:var(--mono); }
  .kc-dates { display:flex; justify-content:space-between; font-size:10px; color:var(--text-faint); font-family:var(--mono); }
  .kc-actions { display:flex; align-items:center; gap:6px; margin-top:2px; }
  .kc-btn { display:flex; align-items:center; gap:4px; padding:5px 10px; border-radius:5px; border:1px solid; background:transparent; cursor:pointer; font-family:var(--sans); font-size:12px; font-weight:700; transition:all 0.15s; }
  .kc-btn.primary { border-color:var(--border2); color:var(--text-dim); }
  .kc-btn.primary:hover { border-color:var(--accent); color:var(--accent); }
  .kc-btn.danger  { border-color:transparent; color:var(--text-faint); margin-left:auto; }
  .kc-btn.danger:hover { border-color:var(--red); color:var(--red); }
  .kc-rotated { font-size:10px; color:var(--text-faint); font-family:var(--mono); }
`;
