import { useState } from 'react';
import { Terminal, Copy, Check } from 'lucide-react';

interface Props {
  command: string;
}

// PKCS#11 mapping for each gRPC method — shown in status bar
const PKCS11_STATUS: Record<string, { fn: string; mech: string }> = {
  CreateKey:  { fn: 'C_GenerateKey / C_GenerateKeyPair',                       mech: 'CKM_AES_KEY_GEN / CKM_RSA_PKCS_KEY_PAIR_GEN' },
  ListKeys:   { fn: 'C_FindObjectsInit → C_FindObjects → C_FindObjectsFinal',  mech: 'CKO_SECRET_KEY / CKO_PRIVATE_KEY' },
  GetKey:     { fn: 'C_GetAttributeValue',                                      mech: 'CKA_LABEL / CKA_ID' },
  DeleteKey:  { fn: 'C_DestroyObject',                                          mech: '(no mechanism — object destruction)' },
  RotateKey:  { fn: 'C_GenerateKey → C_DestroyObject',                          mech: 'CKM_AES_KEY_GEN + destroy old' },
  Encrypt:    { fn: 'C_EncryptInit → C_Encrypt',                                mech: 'CKM_AES_CBC_PAD / CKM_RSA_PKCS_OAEP' },
  Decrypt:    { fn: 'C_DecryptInit → C_Decrypt',                                mech: 'CKM_AES_CBC_PAD / CKM_RSA_PKCS_OAEP' },
  GetPolicy:  { fn: 'C_GetAttributeValue (policy layer)',                        mech: 'PostgreSQL-backed — not a PKCS#11 primitive' },
  SetPolicy:  { fn: 'C_SetAttributeValue (policy layer)',                        mech: 'PostgreSQL-backed — not a PKCS#11 primitive' },
  SetPolicy2: { fn: 'C_SetAttributeValue (policy layer)',                        mech: 'CKA_ALLOWED_MECHANISMS' },
  HAFailover: { fn: '(gateway re-routes)',                                       mech: 'No PKCS#11 call — network-layer failover' },
};

function detectRPC(command: string): string | null {
  const match = command.match(/KeyManagementService\/(\w+)/);
  if (match) return match[1];
  if (command.includes('HAFailover') || command.includes('Failover')) return 'HAFailover';
  if (command.includes('LoadSM') || command.includes('ResetSM')) return null;
  return null;
}

export function CommandBar({ command }: Props) {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const rpc = detectRPC(command);
  const pkcs = rpc ? PKCS11_STATUS[rpc] : null;

  return (
    <div className="cmdbar-wrap">
      <div className="cmdbar">
        <div className="cmdbar-label">
          <Terminal size={12} />
          <span>gRPC CLI</span>
        </div>
        <pre className="cmdbar-cmd">{command}</pre>
        <button className="cmdbar-copy" onClick={copy} title="Copy to clipboard">
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>

      {pkcs && (
        <div className="pkcs-statusbar">
          <span className="pkcs-pill">PKCS#11</span>
          <span className="pkcs-rpc-name">{rpc}</span>
          <span className="pkcs-arrow">→</span>
          <span className="pkcs-fn-text">{pkcs.fn}</span>
          <span className="pkcs-sep-dot">·</span>
          <span className="pkcs-mech-text">{pkcs.mech}</span>
        </div>
      )}

      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  .cmdbar-wrap {
    display: flex; flex-direction: column; flex-shrink: 0;
  }
  .cmdbar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 16px;
    background: #050a10;
    border-top: 1px solid #1a2e44;
    min-height: 44px;
  }
  .cmdbar-label {
    display: flex; align-items: center; gap: 5px;
    font-size: 10px; font-family: var(--mono);
    color: var(--accent); text-transform: uppercase;
    letter-spacing: 0.08em; white-space: nowrap; flex-shrink: 0;
  }
  .cmdbar-cmd {
    flex: 1; font-family: var(--mono); font-size: 11px;
    color: #7aadcc; white-space: pre; overflow: hidden;
    text-overflow: ellipsis; margin: 0;
    line-height: 1.5;
  }
  .cmdbar-copy {
    flex-shrink: 0; padding: 4px 8px; border-radius: 4px;
    border: 1px solid #1a2e44; background: transparent;
    color: var(--text-dim); cursor: pointer; transition: all 0.15s;
    display: flex; align-items: center;
  }
  .cmdbar-copy:hover { border-color: var(--accent); color: var(--accent); }

  /* PKCS#11 status bar — shown whenever a gRPC RPC is detected */
  .pkcs-statusbar {
    display: flex; align-items: center; gap: 7px;
    padding: 4px 16px;
    background: #030508; border-top: 1px solid #0d1a28;
    font-family: var(--mono); font-size: 10px;
    overflow: hidden; white-space: nowrap;
  }
  .pkcs-pill {
    flex-shrink: 0;
    background: rgba(168,85,247,0.12); border: 1px solid rgba(168,85,247,0.3);
    color: #c084fc; padding: 1px 6px; border-radius: 3px;
    font-weight: 700; letter-spacing: 0.06em; font-size: 9px;
  }
  .pkcs-rpc-name { color: var(--accent); flex-shrink: 0; font-weight: 700; }
  .pkcs-arrow { color: var(--text-faint); flex-shrink: 0; }
  .pkcs-fn-text { color: #7aadcc; flex-shrink: 0; }
  .pkcs-sep-dot { color: #1a3050; flex-shrink: 0; }
  .pkcs-mech-text { color: var(--green); overflow: hidden; text-overflow: ellipsis; }
`;
