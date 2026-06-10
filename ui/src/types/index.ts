// ─────────────────────────────────────────────────────────────────────────────
// STATE MACHINE — fully data-driven from JSON. No hardcoded state/action names.
// ─────────────────────────────────────────────────────────────────────────────

export type StateName  = string;
export type ActionName = string;

export interface SMTransition {
  id:           string;
  from:         StateName;
  to:           StateName;
  action:       ActionName;
  description:  string;
  dangerous?:   boolean;   // requires confirm dialog + red colouring
  special?:     string;    // "rotate" = create new key, deactivate old
}

export interface SMState {
  name:      StateName;
  label?:    string;      // display text (defaults to name.toUpperCase())
  sublabel?: string;      // shown in tooltip
  terminal?: boolean;     // no outgoing transitions
  color?:    string;      // hex; auto-assigned if absent
}

export interface StateMachineDef {
  version:       string;
  description:   string;
  initial_state: StateName;
  states:        SMState[];
  transitions:   SMTransition[];
}

// ─── Runtime helpers ──────────────────────────────────────────────────────────

const PALETTE = [
  '#a855f7','#0099ff','#00ff88','#ffaa00',
  '#5a7a99','#8899aa','#ff3366','#ff0000',
  '#00e5ff','#f59e0b','#10b981','#6366f1',
];

export function smColor(def: StateMachineDef, name: StateName): string {
  const s = def.states.find(s => s.name === name);
  if (s?.color) return s.color;
  const i = def.states.findIndex(s => s.name === name);
  return PALETTE[i % PALETTE.length];
}

export function smState(def: StateMachineDef, name: StateName): SMState | undefined {
  return def.states.find(s => s.name === name);
}

export function smFrom(def: StateMachineDef, from: StateName): SMTransition[] {
  return def.transitions.filter(t => t.from === from);
}

export function smIsTerminal(def: StateMachineDef, name: StateName): boolean {
  return def.states.find(s => s.name === name)?.terminal === true;
}

export function smValidate(def: StateMachineDef): string[] {
  const errors: string[] = [];
  const names = new Set(def.states.map(s => s.name));
  if (!def.initial_state) errors.push('initial_state required');
  if (!names.has(def.initial_state)) errors.push(`initial_state "${def.initial_state}" not in states`);
  const ids = new Set<string>();
  for (const tx of def.transitions) {
    if (!tx.id) errors.push('transition missing id');
    if (ids.has(tx.id)) errors.push(`duplicate transition id "${tx.id}"`);
    ids.add(tx.id);
    if (!names.has(tx.from)) errors.push(`tx "${tx.id}": unknown from "${tx.from}"`);
    if (!names.has(tx.to))   errors.push(`tx "${tx.id}": unknown to "${tx.to}"`);
    if (!tx.action) errors.push(`tx "${tx.id}": action required`);
  }
  return errors;
}

// ─── Layout engine: BFS-layered graph, works for any SM definition ────────────
export interface NodePos { x: number; y: number; }

export function smLayout(def: StateMachineDef, W: number, H: number): Map<StateName, NodePos> {
  const states = def.states.map(s => s.name);
  const layer  = new Map<StateName, number>();
  const q: StateName[] = [def.initial_state];
  layer.set(def.initial_state, 0);
  const vis = new Set<StateName>([def.initial_state]);

  while (q.length) {
    const cur = q.shift()!;
    const l   = layer.get(cur)!;
    for (const tx of def.transitions) {
      if (tx.from === cur && tx.from !== tx.to && !vis.has(tx.to)) {
        vis.add(tx.to); layer.set(tx.to, l + 1); q.push(tx.to);
      }
    }
  }
  const maxL = Math.max(0, ...layer.values()) + 1;
  // unreachable states get last layer
  for (const s of states) if (!layer.has(s)) layer.set(s, maxL);

  const byLayer = new Map<number, StateName[]>();
  for (const [s, l] of layer) {
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l)!.push(s);
  }

  const numL = Math.max(...byLayer.keys()) + 1;
  const pos  = new Map<StateName, NodePos>();
  const PAD  = 56;

  for (const [l, group] of byLayer) {
    const y = PAD + (l / Math.max(numL - 1, 1)) * (H - PAD * 2);
    group.forEach((s, i) => {
      const x = PAD + ((i + 1) / (group.length + 1)) * (W - PAD * 2);
      pos.set(s, { x, y });
    });
  }
  return pos;
}

// ─────────────────────────────────────────────────────────────────────────────
// DEFAULT STATE MACHINE  (NIST SP 800-57)
// ─────────────────────────────────────────────────────────────────────────────
export const DEFAULT_SM: StateMachineDef = {
  version: '1.0',
  description: 'NIST SP 800-57 Key Lifecycle',
  initial_state: 'generated',
  states: [
    { name: 'generated',   label: 'Generated',   sublabel: 'Key created on HSM',          color: '#a855f7' },
    { name: 'ready',       label: 'Ready',        sublabel: 'Distributed & synced',        color: '#0099ff' },
    { name: 'active',      label: 'Active',       sublabel: 'In production use',           color: '#00ff88' },
    { name: 'suspended',   label: 'Suspended',    sublabel: 'Temporarily halted',          color: '#ffaa00' },
    { name: 'deactivated', label: 'Deactivated',  sublabel: 'No longer in use',            color: '#5a7a99' },
    { name: 'archived',    label: 'Archived',     sublabel: 'Long-term storage',           color: '#8899aa' },
    { name: 'destroyed',   label: 'Destroyed',    sublabel: 'Permanently gone',            color: '#ff3366', terminal: true },
    { name: 'compromised', label: 'Compromised',  sublabel: '🚨 Security breach',         color: '#ff0000', terminal: true },
  ],
  transitions: [
    { id: 't01',  from: 'generated',   to: 'ready',       action: 'distribute',  description: 'Distribute and sync key to replica' },
    { id: 't12',  from: 'ready',       to: 'active',      action: 'activate',    description: 'Activate key for production use' },
    { id: 't23',  from: 'active',      to: 'suspended',   action: 'suspend',     description: 'Temporarily suspend key' },
    { id: 't32',  from: 'suspended',   to: 'active',      action: 'reactivate',  description: 'Reactivate after suspension' },
    { id: 't34',  from: 'suspended',   to: 'deactivated', action: 'deactivate',  description: 'Deactivate from suspended state' },
    { id: 't24',  from: 'active',      to: 'deactivated', action: 'deactivate',  description: 'Deactivate after expiry or policy' },
    { id: 't45',  from: 'deactivated', to: 'destroyed',   action: 'destroy',     description: 'Securely destroy key material', dangerous: true },
    { id: 't46',  from: 'deactivated', to: 'archived',    action: 'archive',     description: 'Archive for long-term verification' },
    { id: 't2c',  from: 'active',      to: 'compromised', action: 'compromise',  description: 'Emergency revocation — key compromised', dangerous: true },
    { id: 't3c',  from: 'suspended',   to: 'compromised', action: 'compromise',  description: 'Mark compromised from suspended state', dangerous: true },
    { id: 't1c',  from: 'ready',       to: 'compromised', action: 'compromise',  description: 'Mark compromised before activation', dangerous: true },
    { id: 'tRot', from: 'active',      to: 'active',      action: 'rotate',      description: 'Rotate — new key created, old deactivated', special: 'rotate' },
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// KeyRecord, etc.  (lifecycleState is plain string — matches any SM)
// ─────────────────────────────────────────────────────────────────────────────

export type KeyAlgorithm =
  | 'AES-128' | 'AES-256' | 'AES-192' | 'ChaCha20-Poly1305' | 'DES3'
  | 'RSA-2048' | 'RSA-3072' | 'RSA-4096'
  | 'ECDSA-P256' | 'ECDSA-P384' | 'ECDSA-P521'
  | 'Ed25519' | 'Ed448' | 'ECDH-P256' | 'ECDH-P384'
  | 'HMAC-SHA256' | 'HMAC-SHA384' | 'HMAC-SHA512' | 'HKDF-SHA256';

export interface KeyAlgorithmSpec {
  algorithm: KeyAlgorithm;
  category: 'symmetric' | 'asymmetric-sign' | 'asymmetric-enc' | 'mac' | 'kdf';
  keySize?: number;
  nistLevel: 'L1'|'L2'|'L3'|'L4'|'L5';
  pkcs11Mechanism: string;
  description: string;
  usages: string[];
  quantum?: 'vulnerable'|'safe';
}

export const KEY_ALGORITHM_SPECS: KeyAlgorithmSpec[] = [
  { algorithm:'AES-128',          category:'symmetric',       keySize:128,  nistLevel:'L3', pkcs11Mechanism:'CKM_AES_KEY_GEN',            description:'AES 128-bit symmetric encryption',         usages:['Encrypt','Decrypt','Wrap'],          quantum:'safe' },
  { algorithm:'AES-256',          category:'symmetric',       keySize:256,  nistLevel:'L5', pkcs11Mechanism:'CKM_AES_KEY_GEN',            description:'AES 256-bit — post-quantum recommended',   usages:['Encrypt','Decrypt','Wrap'],          quantum:'safe' },
  { algorithm:'AES-192',          category:'symmetric',       keySize:192,  nistLevel:'L4', pkcs11Mechanism:'CKM_AES_KEY_GEN',            description:'AES 192-bit symmetric encryption',         usages:['Encrypt','Decrypt','Wrap'],          quantum:'safe' },
  { algorithm:'ChaCha20-Poly1305',category:'symmetric',       keySize:256,  nistLevel:'L5', pkcs11Mechanism:'CKM_CHACHA20_KEY_GEN',       description:'ChaCha20-Poly1305 AEAD',                   usages:['Encrypt','Decrypt'],                 quantum:'safe' },
  { algorithm:'DES3',             category:'symmetric',       keySize:168,  nistLevel:'L1', pkcs11Mechanism:'CKM_DES3_KEY_GEN',           description:'3DES — legacy, avoid for new keys',        usages:['Encrypt','Decrypt'],                 quantum:'vulnerable' },
  { algorithm:'RSA-2048',         category:'asymmetric-sign', keySize:2048, nistLevel:'L3', pkcs11Mechanism:'CKM_RSA_PKCS_KEY_PAIR_GEN',  description:'RSA 2048-bit signing/encryption',          usages:['Sign','Verify','Encrypt','Decrypt'], quantum:'vulnerable' },
  { algorithm:'RSA-3072',         category:'asymmetric-sign', keySize:3072, nistLevel:'L4', pkcs11Mechanism:'CKM_RSA_PKCS_KEY_PAIR_GEN',  description:'RSA 3072-bit — NIST recommended to 2030',  usages:['Sign','Verify','Encrypt','Decrypt'], quantum:'vulnerable' },
  { algorithm:'RSA-4096',         category:'asymmetric-sign', keySize:4096, nistLevel:'L5', pkcs11Mechanism:'CKM_RSA_PKCS_KEY_PAIR_GEN',  description:'RSA 4096-bit high-assurance signing',      usages:['Sign','Verify','Encrypt','Decrypt'], quantum:'vulnerable' },
  { algorithm:'ECDSA-P256',       category:'asymmetric-sign', keySize:256,  nistLevel:'L3', pkcs11Mechanism:'CKM_EC_KEY_PAIR_GEN',         description:'ECDSA P-256 — NIST standard',              usages:['Sign','Verify'],                    quantum:'vulnerable' },
  { algorithm:'ECDSA-P384',       category:'asymmetric-sign', keySize:384,  nistLevel:'L4', pkcs11Mechanism:'CKM_EC_KEY_PAIR_GEN',         description:'ECDSA P-384 — high-security signing',      usages:['Sign','Verify'],                    quantum:'vulnerable' },
  { algorithm:'ECDSA-P521',       category:'asymmetric-sign', keySize:521,  nistLevel:'L5', pkcs11Mechanism:'CKM_EC_KEY_PAIR_GEN',         description:'ECDSA P-521 — maximum EC security level',  usages:['Sign','Verify'],                    quantum:'vulnerable' },
  { algorithm:'Ed25519',          category:'asymmetric-sign', keySize:256,  nistLevel:'L3', pkcs11Mechanism:'CKM_EC_EDWARDS_KEY_PAIR_GEN', description:'Ed25519 EdDSA — fast, modern signing',     usages:['Sign','Verify'],                    quantum:'vulnerable' },
  { algorithm:'Ed448',            category:'asymmetric-sign', keySize:448,  nistLevel:'L5', pkcs11Mechanism:'CKM_EC_EDWARDS_KEY_PAIR_GEN', description:'Ed448 EdDSA — maximum EdDSA security',     usages:['Sign','Verify'],                    quantum:'vulnerable' },
  { algorithm:'ECDH-P256',        category:'asymmetric-enc',  keySize:256,  nistLevel:'L3', pkcs11Mechanism:'CKM_EC_KEY_PAIR_GEN',         description:'ECDH P-256 key agreement',                 usages:['DeriveKey'],                        quantum:'vulnerable' },
  { algorithm:'ECDH-P384',        category:'asymmetric-enc',  keySize:384,  nistLevel:'L4', pkcs11Mechanism:'CKM_EC_KEY_PAIR_GEN',         description:'ECDH P-384 key agreement',                 usages:['DeriveKey'],                        quantum:'vulnerable' },
  { algorithm:'HMAC-SHA256',      category:'mac',             keySize:256,  nistLevel:'L3', pkcs11Mechanism:'CKM_SHA256_HMAC',             description:'HMAC-SHA256 message authentication',        usages:['Sign','Verify'],                    quantum:'safe' },
  { algorithm:'HMAC-SHA384',      category:'mac',             keySize:384,  nistLevel:'L4', pkcs11Mechanism:'CKM_SHA384_HMAC',             description:'HMAC-SHA384 message authentication',        usages:['Sign','Verify'],                    quantum:'safe' },
  { algorithm:'HMAC-SHA512',      category:'mac',             keySize:512,  nistLevel:'L5', pkcs11Mechanism:'CKM_SHA512_HMAC',             description:'HMAC-SHA512 message authentication',        usages:['Sign','Verify'],                    quantum:'safe' },
  { algorithm:'HKDF-SHA256',      category:'kdf',             keySize:256,  nistLevel:'L3', pkcs11Mechanism:'CKM_HKDF_KEY_GEN',            description:'HKDF-SHA256 key derivation function',      usages:['DeriveKey'],                        quantum:'safe' },
];

export interface LifecycleEvent {
  timestamp: string;
  action:    ActionName;
  fromState: StateName;
  toState:   StateName;
  actor:     string;
  reason?:   string;
}

export interface KeyRecord {
  keyId:          string;
  label?:         string;
  algorithm:      KeyAlgorithm;
  lifecycleState: StateName;
  createdAt:      string;
  updatedAt:      string;
  expiresAt?:     string;
  rotatedFrom?:   string;
  rotatedTo?:     string;
  description?:   string;
  haNode:         'primary'|'replica'|'both';
  history:        LifecycleEvent[];
  tags?:          Record<string,string>;
}

export interface HSMStateSnapshot {
  version:       '1.0';
  exportedAt:    string;
  stateMachine?: StateMachineDef;
  haNodes:       HANode[];
  keys:          KeyRecord[];
  auditLog:      AuditEntry[];
}

export interface HANode {
  nodeId:    string;
  address:   string;
  role:      'primary'|'replica';
  status:    'healthy'|'degraded'|'offline'|'unknown';
  lastSeen?: string;
}

export interface AuditEntry {
  id:         string;
  keyId?:     string;
  operation:  string;
  actor:      string;
  result:     'success'|'failure';
  errorMsg?:  string;
  timestamp:  string;
}
