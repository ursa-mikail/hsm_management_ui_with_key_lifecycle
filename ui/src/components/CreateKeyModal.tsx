import { useState } from 'react';
import type { KeyAlgorithm } from '../types';
import { KEY_ALGORITHM_SPECS } from '../types';
import { X, Shield } from 'lucide-react';

interface Props {
  onClose: () => void;
  onCreate: (label: string, algorithm: KeyAlgorithm, description?: string) => void;
}

type Category = 'symmetric' | 'asymmetric-sign' | 'asymmetric-enc' | 'mac' | 'kdf';

const CAT_LABELS: Record<Category, string> = {
  'symmetric':      '🔒 Symmetric Encryption',
  'asymmetric-sign':'✍️  Signing (Asymmetric)',
  'asymmetric-enc': '📦 Asymmetric Encryption',
  'mac':            '🔏 MAC / HMAC',
  'kdf':            '🧪 Key Derivation',
};

export function CreateKeyModal({ onClose, onCreate }: Props) {
  const [label, setLabel]       = useState('');
  const [algorithm, setAlgo]    = useState<KeyAlgorithm>('AES-256');
  const [description, setDesc]  = useState('');
  const [category, setCategory] = useState<Category>('symmetric');

  const cats = Array.from(new Set(KEY_ALGORITHM_SPECS.map(s => s.category))) as Category[];
  const filtered = KEY_ALGORITHM_SPECS.filter(s => s.category === category);
  const selected = KEY_ALGORITHM_SPECS.find(s => s.algorithm === algorithm);

  function handleCategoryChange(cat: Category) {
    setCategory(cat);
    const first = KEY_ALGORITHM_SPECS.find(s => s.category === cat);
    if (first) setAlgo(first.algorithm);
  }

  function submit() {
    if (!label.trim()) return;
    onCreate(label.trim(), algorithm, description.trim() || undefined);
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="ck-modal" onClick={e => e.stopPropagation()}>
        <div className="ck-header">
          <div className="ck-title">
            <Shield size={18} />
            Create New HSM Key
          </div>
          <button className="ck-close" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="ck-body">
          {/* Label */}
          <div className="ck-field">
            <label className="ck-label">Key Label <span className="req">*</span></label>
            <input
              className="ck-input"
              placeholder="e.g. prod-db-encrypt, api-signing-key"
              value={label}
              onChange={e => setLabel(e.target.value)}
              autoFocus
            />
          </div>

          {/* Category tabs */}
          <div className="ck-field">
            <label className="ck-label">Key Category</label>
            <div className="cat-tabs">
              {cats.map(cat => (
                <button
                  key={cat}
                  className={`cat-tab ${category === cat ? 'active' : ''}`}
                  onClick={() => handleCategoryChange(cat)}
                >
                  {CAT_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          {/* Algorithm grid */}
          <div className="ck-field">
            <label className="ck-label">Algorithm</label>
            <div className="algo-grid">
              {filtered.map(spec => (
                <button
                  key={spec.algorithm}
                  className={`algo-card ${algorithm === spec.algorithm ? 'selected' : ''}`}
                  onClick={() => setAlgo(spec.algorithm)}
                >
                  <div className="algo-name">{spec.algorithm}</div>
                  <div className="algo-meta">
                    <span className={`nist-tag nist-${spec.nistLevel}`}>NIST {spec.nistLevel}</span>
                    {spec.quantum === 'safe' && <span className="pq-tag">PQ✓</span>}
                    {spec.quantum === 'vulnerable' && <span className="pq-vuln">PQ✗</span>}
                    {spec.keySize && <span className="bits-tag">{spec.keySize}b</span>}
                  </div>
                  <div className="algo-desc">{spec.description}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Selected info panel */}
          {selected && (
            <div className="selected-info">
              <div className="si-row">
                <span className="si-k">PKCS#11 Mechanism</span>
                <code className="si-v">{selected.pkcs11Mechanism}</code>
              </div>
              <div className="si-row">
                <span className="si-k">Allowed Usages</span>
                <span className="si-usages">
                  {selected.usages.map(u => <span key={u} className="usage-tag">{u}</span>)}
                </span>
              </div>
              {selected.algorithm === 'DES3' && (
                <div className="si-warn">⚠ 3DES is deprecated — avoid for new keys</div>
              )}
              {selected.quantum === 'vulnerable' && (
                <div className="si-info">ℹ This algorithm is vulnerable to quantum attacks (Shor's algorithm). Consider AES-256 or HMAC for future-proof keys.</div>
              )}
            </div>
          )}

          {/* Description */}
          <div className="ck-field">
            <label className="ck-label">Description <span className="opt">(optional)</span></label>
            <input
              className="ck-input"
              placeholder="What is this key used for?"
              value={description}
              onChange={e => setDesc(e.target.value)}
            />
          </div>
        </div>

        <div className="ck-footer">
          <div className="ck-cmd">
            <span className="cmd-prefix">$</span>
            {`grpcurl -plaintext -H 'user: admin' -d '{}' localhost:9090 kms.v1.KeyManagementService/CreateKey`}
          </div>
          <div className="ck-actions">
            <button className="ck-btn cancel" onClick={onClose}>Cancel</button>
            <button
              className="ck-btn primary"
              onClick={submit}
              disabled={!label.trim()}
            >
              Create Key on HSM
            </button>
          </div>
        </div>
      </div>

      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  .modal-overlay {
    position: fixed; inset: 0; background: rgba(0,0,0,0.8);
    display: flex; align-items: center; justify-content: center;
    z-index: 200; backdrop-filter: blur(6px);
  }
  .ck-modal {
    background: var(--surface); border: 1px solid var(--border2);
    border-radius: 14px; width: min(700px, 95vw);
    max-height: 90vh; display: flex; flex-direction: column;
    box-shadow: 0 30px 80px rgba(0,0,0,0.7);
    overflow: hidden;
  }
  .ck-header {
    display: flex; justify-content: space-between; align-items: center;
    padding: 18px 20px; border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .ck-title { display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; color: #fff; }
  .ck-close {
    width: 28px; height: 28px; border-radius: 6px; border: 1px solid var(--border2);
    background: var(--surface2); color: var(--text-dim); cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: all 0.15s;
  }
  .ck-close:hover { border-color: var(--red); color: var(--red); }

  .ck-body { flex: 1; overflow-y: auto; padding: 18px 20px; display: flex; flex-direction: column; gap: 16px; }
  .ck-footer { padding: 14px 20px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 10px; flex-shrink: 0; background: var(--surface2); }

  .ck-field { display: flex; flex-direction: column; gap: 6px; }
  .ck-label { font-size: 11px; font-family: var(--mono); color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.06em; }
  .req { color: var(--red); }
  .opt { color: var(--text-faint); font-weight: 400; }
  .ck-input {
    padding: 9px 12px; border-radius: 7px; border: 1px solid var(--border2);
    background: var(--surface2); color: var(--text); font-family: var(--sans); font-size: 13px;
    outline: none; transition: border-color 0.15s;
  }
  .ck-input:focus { border-color: var(--accent); }

  .cat-tabs { display: flex; flex-wrap: wrap; gap: 5px; }
  .cat-tab {
    padding: 5px 10px; border-radius: 5px; border: 1px solid var(--border2);
    background: var(--surface2); color: var(--text-dim); cursor: pointer;
    font-family: var(--sans); font-size: 11px; font-weight: 600;
    transition: all 0.15s;
  }
  .cat-tab:hover  { border-color: var(--accent); color: var(--text); }
  .cat-tab.active { border-color: var(--accent); background: rgba(0,229,255,0.1); color: var(--accent); }

  .algo-grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 7px;
  }
  .algo-card {
    padding: 10px 12px; border-radius: 7px; border: 1px solid var(--border);
    background: var(--surface2); cursor: pointer; text-align: left;
    display: flex; flex-direction: column; gap: 5px;
    transition: all 0.15s;
  }
  .algo-card:hover   { border-color: var(--border2); }
  .algo-card.selected { border-color: var(--accent); background: rgba(0,229,255,0.07); }
  .algo-name { font-size: 13px; font-weight: 800; font-family: var(--mono); color: #fff; }
  .algo-card.selected .algo-name { color: var(--accent); }
  .algo-meta { display: flex; gap: 4px; flex-wrap: wrap; }
  .algo-desc { font-size: 10px; color: var(--text-faint); line-height: 1.4; }

  .nist-tag { font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 3px; font-family: var(--mono); }
  .nist-L1 { background: #ff336622; color: #ff3366; }
  .nist-L2 { background: #ff660022; color: #ff6600; }
  .nist-L3 { background: #ffaa0022; color: #ffaa00; }
  .nist-L4 { background: #00aaff22; color: #00aaff; }
  .nist-L5 { background: #00ff8822; color: #00ff88; }
  .pq-tag  { font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 3px; background: #00ff8815; color: #00ff88; font-family: var(--mono); }
  .pq-vuln { font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 3px; background: #ffaa0015; color: #ffaa00; font-family: var(--mono); }
  .bits-tag{ font-size: 9px; padding: 1px 5px; border-radius: 3px; background: var(--surface3); color: var(--text-faint); font-family: var(--mono); }

  .selected-info {
    background: var(--surface2); border: 1px solid var(--border2);
    border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 7px;
  }
  .si-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .si-k   { font-size: 11px; color: var(--text-dim); font-family: var(--mono); min-width: 140px; }
  .si-v   { font-size: 11px; font-family: var(--mono); color: var(--accent); }
  .si-usages { display: flex; gap: 4px; flex-wrap: wrap; }
  .usage-tag { font-size: 10px; padding: 2px 7px; border-radius: 4px; background: var(--surface3); color: var(--accent); font-family: var(--mono); }
  .si-warn { font-size: 11px; color: var(--amber); padding: 6px 10px; border-radius: 5px; background: rgba(255,170,0,0.08); border: 1px solid rgba(255,170,0,0.2); }
  .si-info { font-size: 11px; color: #7aadcc; padding: 6px 10px; border-radius: 5px; background: rgba(0,170,255,0.06); border: 1px solid rgba(0,170,255,0.15); }

  .ck-cmd {
    font-family: var(--mono); font-size: 11px; color: #7aadcc;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .cmd-prefix { color: var(--green); margin-right: 6px; }
  .ck-actions { display: flex; gap: 8px; justify-content: flex-end; }
  .ck-btn {
    padding: 9px 20px; border-radius: 7px; border: 1px solid;
    cursor: pointer; font-family: var(--sans); font-size: 13px; font-weight: 700;
    transition: all 0.15s;
  }
  .ck-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .ck-btn.cancel  { border-color: var(--border2); background: var(--surface2); color: var(--text-dim); }
  .ck-btn.cancel:hover { border-color: var(--text-dim); color: var(--text); }
  .ck-btn.primary { border-color: var(--green); background: rgba(0,255,136,0.1); color: var(--green); }
  .ck-btn.primary:not(:disabled):hover { background: rgba(0,255,136,0.2); }
`;
