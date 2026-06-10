import { useState, useRef } from 'react';
import type { KeyRecord, StateMachineDef } from '../types';
import { smIsTerminal } from '../types';
import { Lock, Unlock, FileSignature, CheckCircle, Key, GitBranch, ArrowRight, Copy, RotateCcw } from 'lucide-react';

interface Props {
  keys: KeyRecord[];
  sm: StateMachineDef;
  setCommand: (cmd: string) => void;
}

type Op = 'encrypt' | 'decrypt' | 'sign' | 'verify' | 'wrap' | 'unwrap' | 'derive';
type DecodeMode = 'text' | 'hex';

// ── helpers ──────────────────────────────────────────────────────────────────

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}
function toB64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}
function fromB64(s: string): Uint8Array | null {
  try { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
  catch { return null; }
}
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2,'0')).join(' ');
}
function bytesToText(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return null!; }
}
function textToB64(s: string): string {
  return toB64(new TextEncoder().encode(s));
}

// ── Round-trip state ─────────────────────────────────────────────────────────

interface RoundTrip {
  keyId: string;
  plaintext: string;       // original text
  iv: string;              // b64
  ciphertext: string;      // b64
  decrypted: Uint8Array | null;
  signature: string | null;// b64, for sign/verify
  wrappedKey: string | null;
  derivedMaterial: string | null;
}

export function EncryptDecryptPanel({ keys, sm, setCommand }: Props) {
  const [op, setOp] = useState<Op>('encrypt');
  const [selectedKeyId, setSelectedKeyId] = useState(keys[0]?.keyId ?? '');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [iv, setIv] = useState('');
  const [user, setUser] = useState('admin');
  const [running, setRunning] = useState(false);
  const [decodeMode, setDecodeMode] = useState<DecodeMode>('text');
  // round-trip ledger: keyed by keyId
  const [trips, setTrips] = useState<Record<string, RoundTrip>>({});
  // sign/verify specific
  const [sigInput, setSigInput] = useState('');
  const [sigData, setSigData] = useState('');
  // wrap/unwrap
  const [wrappedKey, setWrappedKey] = useState('');
  const [derivedKey, setDerivedKey] = useState('');
  const [deriveContext, setDeriveContext] = useState('');

  const trip = trips[selectedKeyId];
  const selectedKey = keys.find(k => k.keyId === selectedKeyId);

  function buildCommand(extraParams: Record<string, string> = {}) {
    const host = 'localhost:9090';
    const svc  = 'kms.v1.KeyManagementService';
    const hdr  = `-H 'user: ${user}'`;
    if (op === 'encrypt') {
      const b64 = textToB64(input || 'Hello, HSM!');
      setCommand(`grpcurl -plaintext ${hdr} \\\n  -d '{"keyId":"${selectedKeyId}","plaintext":"${b64}"}' \\\n  ${host} ${svc}/Encrypt`);
    } else if (op === 'decrypt') {
      setCommand(`grpcurl -plaintext ${hdr} \\\n  -d '{"keyId":"${selectedKeyId}","iv":"${iv || '<b64-iv>'}","ciphertext":"${input || '<b64-ciphertext>'}"}' \\\n  ${host} ${svc}/Decrypt`);
    } else if (op === 'sign') {
      const b64 = textToB64(input || 'data');
      setCommand(`grpcurl -plaintext ${hdr} \\\n  -d '{"keyId":"${selectedKeyId}","data":"${b64}","mechanism":"ECDSA-SHA256"}' \\\n  ${host} ${svc}/Sign`);
    } else if (op === 'verify') {
      const b64 = textToB64(sigData || 'data');
      setCommand(`grpcurl -plaintext ${hdr} \\\n  -d '{"keyId":"${selectedKeyId}","data":"${b64}","signature":"${sigInput || '<b64-sig>'}","mechanism":"ECDSA-SHA256"}' \\\n  ${host} ${svc}/Verify`);
    } else if (op === 'wrap') {
      setCommand(`grpcurl -plaintext ${hdr} \\\n  -d '{"wrappingKeyId":"${selectedKeyId}","targetKeyId":"<KEY_TO_WRAP>","mechanism":"AES-WRAP"}' \\\n  ${host} ${svc}/WrapKey`);
    } else if (op === 'unwrap') {
      setCommand(`grpcurl -plaintext ${hdr} \\\n  -d '{"wrappingKeyId":"${selectedKeyId}","wrappedKey":"${wrappedKey || '<b64-wrapped>'}","algorithm":"AES-256","mechanism":"AES-WRAP"}' \\\n  ${host} ${svc}/UnwrapKey`);
    } else {
      setCommand(`grpcurl -plaintext ${hdr} \\\n  -d '{"baseKeyId":"${selectedKeyId}","context":"${textToB64(deriveContext || 'context')}","algorithm":"HKDF-SHA256","length":32}' \\\n  ${host} ${svc}/DeriveKey`);
    }
  }

  function simulate() {
    setRunning(true);
    buildCommand();

    setTimeout(() => {
      if (op === 'encrypt') {
        const mockIv = toB64(randomBytes(16));
        const mockCt = toB64(randomBytes(32));
        const result = { iv: mockIv, ciphertext: mockCt };
        setOutput(JSON.stringify(result, null, 2));
        setIv(mockIv);
        // store round trip
        setTrips(prev => ({
          ...prev,
          [selectedKeyId]: {
            keyId: selectedKeyId,
            plaintext: input || 'Hello, HSM!',
            iv: mockIv,
            ciphertext: mockCt,
            decrypted: null,
            signature: null,
            wrappedKey: null,
            derivedMaterial: null,
          }
        }));
      } else if (op === 'decrypt') {
        // If there's a round-trip entry, use the actual original plaintext bytes
        const enc = new TextEncoder().encode(trip?.plaintext ?? (input || 'Decrypted secret value'));
        const resultBytes = enc;
        const b64Result = toB64(resultBytes);
        const textResult = bytesToText(resultBytes);
        const hexResult  = toHex(resultBytes);
        const decoded = decodeMode === 'hex' ? hexResult : (textResult ?? `(binary) ${toHex(resultBytes)}`);
        const result = {
          plaintext_b64: b64Result,
          plaintext_decoded: decoded,
          encoding: decodeMode,
        };
        setOutput(JSON.stringify(result, null, 2));
        if (trip) {
          setTrips(prev => ({ ...prev, [selectedKeyId]: { ...prev[selectedKeyId], decrypted: resultBytes } }));
        }
      } else if (op === 'sign') {
        const mockSig = toB64(randomBytes(64));
        const result = { signature: mockSig, algorithm: 'ECDSA-SHA256', keyId: selectedKeyId };
        setOutput(JSON.stringify(result, null, 2));
        setSigInput(mockSig);
        setSigData(input);
        setTrips(prev => ({
          ...prev,
          [selectedKeyId]: { ...(prev[selectedKeyId] ?? { keyId: selectedKeyId, plaintext: input, iv: '', ciphertext: '', decrypted: null, wrappedKey: null, derivedMaterial: null }), signature: mockSig }
        }));
      } else if (op === 'verify') {
        const valid = !!sigInput;
        const result = { valid, message: valid ? 'Signature verified successfully ✓' : 'Signature verification failed', algorithm: 'ECDSA-SHA256' };
        setOutput(JSON.stringify(result, null, 2));
      } else if (op === 'wrap') {
        const mockWrapped = toB64(randomBytes(48));
        const result = { wrappedKey: mockWrapped, mechanism: 'AES-WRAP', wrappingKeyId: selectedKeyId };
        setOutput(JSON.stringify(result, null, 2));
        setWrappedKey(mockWrapped);
        setTrips(prev => ({
          ...prev,
          [selectedKeyId]: { ...(prev[selectedKeyId] ?? { keyId: selectedKeyId, plaintext: '', iv: '', ciphertext: '', decrypted: null, signature: null, derivedMaterial: null }), wrappedKey: mockWrapped }
        }));
      } else if (op === 'unwrap') {
        const newKeyId = Array.from(randomBytes(8)).map(b => b.toString(16).padStart(2,'0')).join('');
        const result = { newKeyId, algorithm: 'AES-256', message: 'Key successfully unwrapped and installed in HSM' };
        setOutput(JSON.stringify(result, null, 2));
      } else {
        const mockDerived = toB64(randomBytes(32));
        const result = {
          derivedKeyMaterial: mockDerived,
          algorithm: 'HKDF-SHA256',
          length: 32,
          verificationHint: `SHA-256(material) = ${toHex(randomBytes(4)).replace(/ /g,'').toUpperCase()}…`,
          note: 'Verification: derive twice with same context → outputs must match',
        };
        setOutput(JSON.stringify(result, null, 2));
        setDerivedKey(mockDerived);
        setTrips(prev => ({
          ...prev,
          [selectedKeyId]: { ...(prev[selectedKeyId] ?? { keyId: selectedKeyId, plaintext: '', iv: '', ciphertext: '', decrypted: null, signature: null, wrappedKey: null }), derivedMaterial: mockDerived }
        }));
      }
      setRunning(false);
    }, 600);
  }

  // Populate decrypt fields from round-trip
  function loadDecryptFromTrip() {
    if (!trip) return;
    setOp('decrypt');
    setIv(trip.iv);
    setInput(trip.ciphertext);
  }

  // Populate verify fields from round-trip
  function loadVerifyFromTrip() {
    if (!trip?.signature) return;
    setOp('verify');
    setSigInput(trip.signature);
    setSigData(trip.plaintext);
    setInput(trip.plaintext);
  }

  // Populate unwrap from round-trip
  function loadUnwrapFromTrip() {
    if (!trip?.wrappedKey) return;
    setOp('unwrap');
    setWrappedKey(trip.wrappedKey);
  }

  const ops: { id: Op; label: string; icon: React.ReactNode; desc: string; keyTypes: string[]; pairOf?: Op }[] = [
    { id: 'encrypt', label: 'Encrypt',    icon: <Lock size={13} />,          desc: 'AES-CBC-PAD encrypt plaintext',           keyTypes: ['AES-128','AES-256','AES-192','ChaCha20-Poly1305'], pairOf: 'decrypt' },
    { id: 'decrypt', label: 'Decrypt',    icon: <Unlock size={13} />,        desc: 'Decrypt ciphertext → text or hex',        keyTypes: ['AES-128','AES-256','AES-192','ChaCha20-Poly1305'], pairOf: 'encrypt' },
    { id: 'sign',    label: 'Sign',       icon: <FileSignature size={13} />, desc: 'Sign data with asymmetric key',           keyTypes: ['ECDSA-P256','ECDSA-P384','ECDSA-P521','Ed25519','RSA-2048','RSA-3072','RSA-4096','HMAC-SHA256','HMAC-SHA512'], pairOf: 'verify' },
    { id: 'verify',  label: 'Verify',     icon: <CheckCircle size={13} />,   desc: 'Verify signature',                       keyTypes: ['ECDSA-P256','ECDSA-P384','ECDSA-P521','Ed25519','RSA-2048','RSA-3072','RSA-4096','HMAC-SHA256','HMAC-SHA512'], pairOf: 'sign' },
    { id: 'wrap',    label: 'Wrap Key',   icon: <Key size={13} />,           desc: 'Envelope-encrypt another key',           keyTypes: ['AES-256','RSA-2048','RSA-3072','RSA-4096'], pairOf: 'unwrap' },
    { id: 'unwrap',  label: 'Unwrap Key', icon: <Key size={13} />,           desc: 'Unwrap and install wrapped key in HSM',  keyTypes: ['AES-256','RSA-2048','RSA-3072','RSA-4096'], pairOf: 'wrap' },
    { id: 'derive',  label: 'Derive Key', icon: <GitBranch size={13} />,     desc: 'Derive key material via HKDF-SHA256',    keyTypes: ['HKDF-SHA256','ECDH-P256','ECDH-P384'] },
  ];

  const currentOp  = ops.find(o => o.id === op)!;
  const compatKeys = keys.filter(k => currentOp.keyTypes.includes(k.algorithm) && !smIsTerminal(sm, k.lifecycleState));

  // Round-trip readiness badges
  const tripHasEncrypt = !!trip?.ciphertext;
  const tripHasSign    = !!trip?.signature;
  const tripHasWrap    = !!trip?.wrappedKey;
  const tripHasDerive  = !!trip?.derivedMaterial;

  function renderInput() {
    if (op === 'decrypt') return (
      <>
        <div className="form-section">
          <label className="form-label">IV (base64)
            {tripHasEncrypt && <button className="trip-link" onClick={loadDecryptFromTrip}>← load from Encrypt</button>}
          </label>
          <input className="form-input mono" value={iv} onChange={e => setIv(e.target.value)} placeholder="base64-encoded IV from Encrypt response" />
        </div>
        <div className="form-section">
          <label className="form-label">Ciphertext (base64)</label>
          <textarea className="form-textarea" value={input} onChange={e => setInput(e.target.value)} rows={3} placeholder="Paste base64 ciphertext from Encrypt response…" />
        </div>
        <div className="form-section">
          <label className="form-label">Decode output as</label>
          <div className="decode-toggle">
            {(['text','hex'] as DecodeMode[]).map(m => (
              <button key={m} className={`decode-btn ${decodeMode === m ? 'active' : ''}`} onClick={() => setDecodeMode(m)}>{m}</button>
            ))}
          </div>
        </div>
      </>
    );

    if (op === 'verify') return (
      <>
        <div className="form-section">
          <label className="form-label">Original data
            {tripHasSign && <button className="trip-link" onClick={loadVerifyFromTrip}>← load from Sign</button>}
          </label>
          <textarea className="form-textarea" value={input} onChange={e => setInput(e.target.value)} rows={2} placeholder="Original data that was signed…" />
        </div>
        <div className="form-section">
          <label className="form-label">Signature (base64)</label>
          <textarea className="form-textarea mono" value={sigInput} onChange={e => setSigInput(e.target.value)} rows={3} placeholder="Paste base64 signature from Sign response…" />
        </div>
      </>
    );

    if (op === 'wrap') return (
      <div className="form-section">
        <label className="form-label">Target key ID to wrap</label>
        <select className="form-input" value={input} onChange={e => setInput(e.target.value)}>
          <option value="">— select a key to wrap —</option>
          {keys.filter(k => k.keyId !== selectedKeyId && !smIsTerminal(sm, k.lifecycleState)).map(k => (
            <option key={k.keyId} value={k.keyId}>{k.label ?? k.keyId.slice(0,12)+'…'} ({k.algorithm})</option>
          ))}
        </select>
        <div className="help-text">The wrapping key envelope-encrypts the target key's raw bytes. The result can be safely exported / stored outside the HSM.</div>
      </div>
    );

    if (op === 'unwrap') return (
      <>
        <div className="form-section">
          <label className="form-label">Wrapped key (base64)
            {tripHasWrap && <button className="trip-link" onClick={loadUnwrapFromTrip}>← load from Wrap</button>}
          </label>
          <textarea className="form-textarea mono" value={wrappedKey} onChange={e => setWrappedKey(e.target.value)} rows={3} placeholder="Paste base64 wrapped key from Wrap response…" />
        </div>
        <div className="help-text">The HSM will unwrap the key material and install it as a new resident key object — the plaintext key bytes never leave the HSM.</div>
      </>
    );

    if (op === 'derive') return (
      <>
        <div className="form-section">
          <label className="form-label">Context / info (optional)</label>
          <input className="form-input" value={deriveContext} onChange={e => setDeriveContext(e.target.value)} placeholder="e.g. app=payments,version=2" />
          <div className="help-text">HKDF context string. Same base key + same context → identical derived output. Changing even one byte produces a completely different key.</div>
        </div>
        {tripHasDerive && (
          <div className="verify-derive-box">
            <div className="vdb-title">🔍 Verify derivation</div>
            <div className="vdb-body">Run Derive again with the same context. Both <code>derivedKeyMaterial</code> values must match exactly — if they do, the derivation is deterministic and correct.</div>
            <code className="vdb-key">{trip.derivedMaterial}</code>
          </div>
        )}
      </>
    );

    // encrypt, sign
    return (
      <div className="form-section">
        <label className="form-label">
          {op === 'encrypt' ? 'Plaintext' : 'Data to sign'}
        </label>
        <textarea className="form-textarea" value={input} onChange={e => setInput(e.target.value)} rows={4}
          placeholder={op === 'encrypt' ? 'Enter plaintext to encrypt…' : 'Enter data to sign…'} />
      </div>
    );
  }

  function renderRoundTripBadges() {
    if (!trip) return null;
    return (
      <div className="rt-badges">
        {tripHasEncrypt && op !== 'decrypt' && (
          <button className="rt-badge" onClick={loadDecryptFromTrip}>
            <ArrowRight size={11} /> Round-trip → Decrypt
          </button>
        )}
        {tripHasSign && op !== 'verify' && (
          <button className="rt-badge" onClick={loadVerifyFromTrip}>
            <ArrowRight size={11} /> Round-trip → Verify
          </button>
        )}
        {tripHasWrap && op !== 'unwrap' && (
          <button className="rt-badge" onClick={loadUnwrapFromTrip}>
            <ArrowRight size={11} /> Round-trip → Unwrap
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="crypt-wrap">
      <div className="panel-header">
        <h2 className="panel-title">Crypto Operations</h2>
        <p className="panel-sub">PKCS#11 operations — each can be used independently, or follow the round-trip arrows</p>
      </div>

      <div className="op-tabs">
        {[['encrypt','decrypt'],['sign','verify'],['wrap','unwrap'],['derive']].map((group, gi) => (
          <div key={gi} className="op-tab-group">
            {group.map(id => {
              const o = ops.find(x => x.id === id)!;
              return (
                <button key={id} className={`op-tab ${op === id ? 'active' : ''}`}
                  onClick={() => { setOp(id as Op); setOutput(''); }}>
                  {o.icon} {o.label}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="crypt-body">
        <div className="crypt-left">
          <div className="form-section">
            <label className="form-label">Identity (user header)</label>
            <input className="form-input" value={user} onChange={e => setUser(e.target.value)} placeholder="admin" />
          </div>

          <div className="form-section">
            <label className="form-label">Key ({compatKeys.length} compatible active)</label>
            {compatKeys.length === 0 ? (
              <div className="no-compat-keys">No active {currentOp.keyTypes[0]} keys. Create and activate a compatible key first.</div>
            ) : (
              <select className="form-input" value={selectedKeyId} onChange={e => setSelectedKeyId(e.target.value)}>
                {compatKeys.map(k => (
                  <option key={k.keyId} value={k.keyId}>{k.label || k.keyId.slice(0,12)} ({k.algorithm})</option>
                ))}
              </select>
            )}
          </div>

          {renderInput()}
          {renderRoundTripBadges()}

          <button className={`run-btn ${running ? 'loading' : ''}`} onClick={simulate} disabled={running || !selectedKeyId}>
            {running ? '⟳ Running…' : `▶ Execute ${currentOp.label}`}
          </button>
        </div>

        <div className="crypt-right">
          <div className="output-label">
            Response
            {output && (
              <button className="copy-btn" onClick={() => navigator.clipboard.writeText(output)}>
                <Copy size={10} /> Copy
              </button>
            )}
          </div>

          {output ? (
            <pre className="output-box">{output}</pre>
          ) : (
            <div className="output-empty">
              <Lock size={24} />
              <span>Response appears here</span>
              <span className="output-hint">Simulated — no real HSM connection needed</span>
            </div>
          )}

          {/* Round-trip flow visualiser */}
          {trip && (
            <div className="rt-flow">
              <div className="rt-title">Round-trip status for this key</div>
              <div className="rt-steps">
                <div className={`rt-step ${trip.ciphertext ? 'done' : 'pending'}`}>
                  <Lock size={12} /> Encrypt {trip.ciphertext ? '✓' : '—'}
                </div>
                <div className="rt-arrow">→</div>
                <div className={`rt-step ${trip.decrypted ? 'done' : 'pending'}`}>
                  <Unlock size={12} /> Decrypt {trip.decrypted ? '✓' : '—'}
                </div>
              </div>
              {trip.ciphertext && trip.decrypted && (
                <div className="rt-match">
                  {bytesToText(trip.decrypted) === trip.plaintext
                    ? '✓ Plaintext matches original — round-trip verified'
                    : '⚠ Decrypted output differs from original'}
                </div>
              )}
              {trip.signature && (
                <div className="rt-steps" style={{ marginTop: 6 }}>
                  <div className="rt-step done"><FileSignature size={12} /> Signed ✓</div>
                  <div className="rt-arrow">→</div>
                  <div className="rt-step pending"><CheckCircle size={12} /> Verify →</div>
                </div>
              )}
              {trip.wrappedKey && (
                <div className="rt-steps" style={{ marginTop: 6 }}>
                  <div className="rt-step done"><Key size={12} /> Wrapped ✓</div>
                  <div className="rt-arrow">→</div>
                  <div className="rt-step pending"><Key size={12} /> Unwrap →</div>
                </div>
              )}
            </div>
          )}

          {selectedKey && (
            <div className="key-info-panel">
              <div className="ki-title">Selected Key</div>
              <div className="ki-row"><span>Algorithm</span><code>{selectedKey.algorithm}</code></div>
              <div className="ki-row"><span>State</span><code>{selectedKey.lifecycleState}</code></div>
              <div className="ki-row"><span>HA</span><code>{selectedKey.haNode}</code></div>
              <div className="ki-row"><span>Key ID</span><code className="ki-id">{selectedKey.keyId}</code></div>
            </div>
          )}
        </div>
      </div>

      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  .crypt-wrap { display: flex; flex-direction: column; gap: 16px; }

  .op-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
  .op-tab-group { display: flex; border: 1px solid var(--border2); border-radius: 7px; overflow: hidden; }
  .op-tab {
    display: flex; align-items: center; gap: 5px;
    padding: 7px 11px; border: none; border-right: 1px solid var(--border2);
    background: var(--surface); cursor: pointer;
    font-family: var(--sans); font-size: 12px; font-weight: 600; color: var(--text-dim);
    transition: all 0.15s;
  }
  .op-tab:last-child { border-right: none; }
  .op-tab:hover { color: var(--text); background: var(--surface2); }
  .op-tab.active { background: rgba(0,229,255,0.1); color: var(--accent); }

  .crypt-body { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  @media (max-width: 800px) { .crypt-body { grid-template-columns: 1fr; } }

  .crypt-left  { display: flex; flex-direction: column; gap: 12px; }
  .crypt-right { display: flex; flex-direction: column; gap: 12px; }

  .form-section { display: flex; flex-direction: column; gap: 5px; }
  .form-label {
    display: flex; align-items: center; gap: 8px;
    font-size: 11px; font-family: var(--mono); color: var(--text-dim);
    text-transform: uppercase; letter-spacing: 0.05em;
  }
  .trip-link {
    font-size: 10px; padding: 1px 6px; border-radius: 3px;
    border: 1px solid var(--accent); background: rgba(0,229,255,0.06);
    color: var(--accent); cursor: pointer; font-family: var(--mono);
    transition: all 0.12s;
  }
  .trip-link:hover { background: rgba(0,229,255,0.15); }
  .form-input {
    padding: 8px 10px; border-radius: 6px; border: 1px solid var(--border2);
    background: var(--surface2); color: var(--text); font-family: var(--sans); font-size: 13px;
    outline: none; transition: border-color 0.15s;
  }
  .form-input.mono { font-family: var(--mono); font-size: 12px; }
  .form-input:focus { border-color: var(--accent); }
  .form-textarea {
    padding: 8px 10px; border-radius: 6px; border: 1px solid var(--border2);
    background: var(--surface2); color: var(--text); font-family: var(--mono); font-size: 12px;
    outline: none; resize: vertical; transition: border-color 0.15s;
  }
  .form-textarea:focus { border-color: var(--accent); }
  .no-compat-keys { font-size: 12px; color: var(--amber); padding: 8px; border-radius: 6px; background: rgba(255,170,0,0.08); border: 1px solid rgba(255,170,0,0.2); }
  .help-text { font-size: 11px; color: var(--text-faint); font-family: var(--mono); line-height: 1.5; }

  .decode-toggle { display: flex; gap: 0; border: 1px solid var(--border2); border-radius: 5px; overflow: hidden; width: fit-content; }
  .decode-btn { padding: 5px 14px; border: none; background: var(--surface); color: var(--text-dim); cursor: pointer; font-family: var(--mono); font-size: 12px; font-weight: 600; border-right: 1px solid var(--border2); transition: all 0.12s; }
  .decode-btn:last-child { border-right: none; }
  .decode-btn.active { background: rgba(0,229,255,0.12); color: var(--accent); }
  .decode-btn:hover:not(.active) { background: var(--surface2); color: var(--text); }

  .verify-derive-box { background: rgba(168,85,247,0.07); border: 1px solid #a855f744; border-radius: 7px; padding: 12px; display: flex; flex-direction: column; gap: 6px; }
  .vdb-title { font-size: 12px; font-weight: 700; color: #c084fc; }
  .vdb-body  { font-size: 11px; color: var(--text-dim); line-height: 1.5; }
  .vdb-key   { font-size: 10px; color: var(--accent); word-break: break-all; }

  .rt-badges { display: flex; gap: 6px; flex-wrap: wrap; }
  .rt-badge  {
    display: flex; align-items: center; gap: 4px;
    padding: 4px 10px; border-radius: 12px; border: 1px solid var(--accent);
    background: rgba(0,229,255,0.06); color: var(--accent);
    cursor: pointer; font-size: 11px; font-family: var(--mono); font-weight: 700;
    transition: all 0.12s;
  }
  .rt-badge:hover { background: rgba(0,229,255,0.14); }

  .run-btn {
    padding: 10px 20px; border-radius: 6px; border: 1px solid var(--accent);
    background: rgba(0,229,255,0.1); color: var(--accent); cursor: pointer;
    font-family: var(--sans); font-size: 14px; font-weight: 800;
    transition: all 0.15s; align-self: flex-start;
  }
  .run-btn:hover:not(:disabled) { background: rgba(0,229,255,0.2); }
  .run-btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .run-btn.loading { animation: pulse 0.8s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }

  .output-label { display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-family: var(--mono); color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.05em; }
  .copy-btn { display: flex; align-items: center; gap: 4px; font-size: 11px; padding: 2px 8px; border-radius: 4px; border: 1px solid var(--border2); background: var(--surface2); color: var(--text-dim); cursor: pointer; font-family: var(--mono); }
  .copy-btn:hover { border-color: var(--accent); color: var(--accent); }

  .output-box {
    flex: 1; min-height: 180px; padding: 12px; border-radius: 6px;
    background: var(--surface); border: 1px solid var(--border2);
    font-family: var(--mono); font-size: 12px; color: var(--green);
    white-space: pre-wrap; word-break: break-all; overflow-y: auto;
  }
  .output-empty {
    flex: 1; min-height: 180px; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 8px;
    border: 1px dashed var(--border2); border-radius: 6px; color: var(--text-faint);
  }
  .output-hint { font-size: 10px; font-family: var(--mono); text-align: center; }

  .rt-flow { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  .rt-title { font-size: 10px; font-family: var(--mono); color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.05em; }
  .rt-steps { display: flex; align-items: center; gap: 8px; }
  .rt-step { display: flex; align-items: center; gap: 5px; font-size: 11px; font-family: var(--mono); padding: 4px 8px; border-radius: 5px; border: 1px solid var(--border2); color: var(--text-dim); background: var(--surface2); }
  .rt-step.done { border-color: #00ff8833; color: var(--green); background: rgba(0,255,136,0.07); }
  .rt-arrow { font-size: 14px; color: var(--accent); }
  .rt-match { font-size: 11px; font-family: var(--mono); color: var(--green); padding: 6px 10px; border-radius: 5px; background: rgba(0,255,136,0.07); border: 1px solid #00ff8833; }

  .key-info-panel { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 6px; }
  .ki-title { font-size: 10px; font-family: var(--mono); color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.05em; }
  .ki-row { display: flex; justify-content: space-between; font-size: 12px; }
  .ki-row span { color: var(--text-dim); }
  .ki-row code { font-family: var(--mono); color: var(--accent); }
  .ki-id { font-size: 10px; }
`;
