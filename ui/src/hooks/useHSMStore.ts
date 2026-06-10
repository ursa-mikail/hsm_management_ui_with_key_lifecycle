import { useState, useCallback } from 'react';
import type {
  KeyRecord, KeyAlgorithm, HANode, AuditEntry,
  HSMStateSnapshot, LifecycleEvent, StateMachineDef,
} from '../types';
import { DEFAULT_SM, smFrom, smIsTerminal } from '../types';

function makeId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map(b => b.toString(16).padStart(2,'0')).join('');
}
function now() { return new Date().toISOString(); }

const INIT_NODES: HANode[] = [
  { nodeId:'node-primary', address:'localhost:9090', role:'primary', status:'healthy', lastSeen:now() },
  { nodeId:'node-replica', address:'localhost:9091', role:'replica', status:'healthy', lastSeen:now() },
];

const INIT_KEYS: KeyRecord[] = [
  {
    keyId:'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', label:'prod-data-enc', algorithm:'AES-256',
    lifecycleState:'active',
    createdAt:new Date(Date.now()-86400000*30).toISOString(),
    updatedAt:new Date(Date.now()-86400000*2).toISOString(),
    expiresAt:new Date(Date.now()+86400000*335).toISOString(),
    description:'Production database encryption key', haNode:'both',
    history:[
      {timestamp:new Date(Date.now()-86400000*30).toISOString(),action:'distribute',fromState:'generated',toState:'ready',actor:'admin',reason:'Initial deployment'},
      {timestamp:new Date(Date.now()-86400000*29).toISOString(),action:'activate',fromState:'ready',toState:'active',actor:'admin',reason:'Production ready'},
    ],
    tags:{env:'production',team:'platform'},
  },
  {
    keyId:'b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5', label:'api-signing', algorithm:'ECDSA-P256',
    lifecycleState:'active',
    createdAt:new Date(Date.now()-86400000*10).toISOString(),
    updatedAt:new Date(Date.now()-86400000*1).toISOString(),
    description:'API JWT signing key', haNode:'primary',
    history:[
      {timestamp:new Date(Date.now()-86400000*10).toISOString(),action:'distribute',fromState:'generated',toState:'ready',actor:'admin'},
      {timestamp:new Date(Date.now()-86400000*9).toISOString(),action:'activate',fromState:'ready',toState:'active',actor:'devops'},
    ],
    tags:{env:'production',purpose:'jwt'},
  },
  {
    keyId:'c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6', label:'backup-wrap', algorithm:'AES-256',
    lifecycleState:'generated',
    createdAt:new Date(Date.now()-3600000).toISOString(),
    updatedAt:new Date(Date.now()-3600000).toISOString(),
    description:'Backup encryption wrapping key', haNode:'primary', history:[], tags:{env:'backup'},
  },
];

const INIT_AUDIT: AuditEntry[] = [
  {id:'1',keyId:'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',operation:'Encrypt', actor:'service-api',result:'success',timestamp:new Date(Date.now()-60000).toISOString()},
  {id:'2',keyId:'b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5',operation:'GetKey',  actor:'admin',      result:'success',timestamp:new Date(Date.now()-120000).toISOString()},
  {id:'3',keyId:'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',operation:'Decrypt', actor:'service-api',result:'success',timestamp:new Date(Date.now()-180000).toISOString()},
];

export interface HSMStore {
  keys:        KeyRecord[];
  nodes:       HANode[];
  auditLog:    AuditEntry[];
  lastCommand: string;
  sm:          StateMachineDef;

  createKey:         (label:string, algorithm:KeyAlgorithm, description?:string) => KeyRecord;
  deleteKey:         (keyId:string) => void;
  transition:        (keyId:string, action:string, reason?:string, actor?:string) => void;
  toggleNodeStatus:  (nodeId:string) => void;
  failoverNode:      (nodeId:string) => void;
  exportState:       () => HSMStateSnapshot;
  importState:       (snap:HSMStateSnapshot) => void;
  loadSM:            (def:StateMachineDef) => void;
  resetSM:           () => void;
  setCommand:        (cmd:string) => void;
}

export function useHSMStore(): HSMStore {
  const [sm,       setSm]       = useState<StateMachineDef>(DEFAULT_SM);
  const [keys,     setKeys]     = useState<KeyRecord[]>(INIT_KEYS);
  const [nodes,    setNodes]    = useState<HANode[]>(INIT_NODES);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>(INIT_AUDIT);
  const [lastCommand, setCmd]   = useState(
    "grpcurl -plaintext -H 'user: admin' -d '{}' localhost:9090 kms.v1.KeyManagementService/ListKeys"
  );

  const audit = useCallback((op:string, keyId?:string, actor='admin', result:'success'|'failure'='success') => {
    setAuditLog(p => [{id:String(Date.now()),keyId,operation:op,actor,result,timestamp:now()},...p.slice(0,99)]);
  },[]);

  const createKey = useCallback((label:string, algorithm:KeyAlgorithm, description?:string): KeyRecord => {
    const keyId = makeId();
    const key: KeyRecord = {
      keyId, label, algorithm,
      lifecycleState: sm.initial_state,
      createdAt:now(), updatedAt:now(),
      description, haNode:'primary', history:[], tags:{},
    };
    setKeys(p => [key,...p]);
    audit('CreateKey', keyId);
    setCmd(`grpcurl -plaintext -H 'user: admin' -d '{}' localhost:9090 kms.v1.KeyManagementService/CreateKey`);
    return key;
  },[sm, audit]);

  const deleteKey = useCallback((keyId:string) => {
    setKeys(p => p.filter(k => k.keyId !== keyId));
    audit('DeleteKey', keyId);
    setCmd(`grpcurl -plaintext -H 'user: admin' -d '{"keyId":"${keyId}"}' localhost:9090 kms.v1.KeyManagementService/DeleteKey`);
  },[audit]);

  // ── Core transition — called once, returns the new keys array ─────────────
  const transition = useCallback((keyId:string, action:string, reason?:string, actor='admin') => {
    setKeys(prev => {
      const key = prev.find(k => k.keyId === keyId);
      if (!key) return prev;
      if (smIsTerminal(sm, key.lifecycleState)) return prev;

      const allowed = smFrom(sm, key.lifecycleState);
      const tx = allowed.find(t => t.action === action);
      if (!tx) return prev;

      // ── Rotate: create new key, deactivate old ────────────────────────────
      if (tx.special === 'rotate') {
        const newId = makeId();
        // Find which state "deactivate" leads to from current state (or tx.from)
        const deactivateTx = sm.transitions.find(t => t.from === tx.from && t.action === 'deactivate');
        const oldNextState = deactivateTx ? deactivateTx.to : tx.from;

        const newKey: KeyRecord = {
          ...key, keyId:newId,
          label: key.label ? `${key.label}-rotated` : undefined,
          lifecycleState: tx.to,
          createdAt:now(), updatedAt:now(),
          rotatedFrom:keyId, haNode:'both',
          history:[{timestamp:now(),action,fromState:sm.initial_state,toState:tx.to,actor,reason:reason??'Key rotation'}],
        };
        const oldKey: KeyRecord = {
          ...key, lifecycleState:oldNextState, rotatedTo:newId, updatedAt:now(),
          history:[...key.history,{timestamp:now(),action,fromState:key.lifecycleState,toState:oldNextState,actor,reason:reason??'Superseded by rotation'}],
        };
        audit('RotateKey', keyId, actor);
        setCmd(`grpcurl -plaintext -H 'user: ${actor}' -d '{"keyId":"${keyId}"}' localhost:9090 kms.v1.KeyManagementService/RotateKey`);
        return [newKey, ...prev.map(k => k.keyId === keyId ? oldKey : k)];
      }

      // ── Normal transition ──────────────────────────────────────────────────
      const event: LifecycleEvent = {
        timestamp:now(), action,
        fromState:key.lifecycleState, toState:tx.to,
        actor, reason,
      };
      audit(`Lifecycle:${action}`, keyId, actor);
      const grpcOp = action==='destroy' ? 'DeleteKey' : action==='activate' ? 'SetPolicy' : 'GetKey';
      setCmd(`grpcurl -plaintext -H 'user: ${actor}' -d '{"keyId":"${keyId}"}' localhost:9090 kms.v1.KeyManagementService/${grpcOp}`);
      return prev.map(k => k.keyId !== keyId ? k : {
        ...k,
        lifecycleState:tx.to, updatedAt:now(),
        haNode: tx.to === 'active' ? 'both' : k.haNode,
        history:[...k.history, event],
      });
    });
  },[sm, audit]);

  const toggleNodeStatus = useCallback((nodeId:string) => {
    setNodes(p => p.map(n => {
      if (n.nodeId !== nodeId) return n;
      const cycle: HANode['status'][] = ['healthy','degraded','offline'];
      return {...n, status:cycle[(cycle.indexOf(n.status)+1)%cycle.length], lastSeen:now()};
    }));
    setCmd(`grpcurl -plaintext ${nodeId==='node-primary'?'localhost:9090':'localhost:9091'} list`);
  },[]);

  const failoverNode = useCallback((nodeId:string) => {
    setNodes(p => p.map(n => ({...n, role:n.nodeId===nodeId?'replica':'primary', status:n.nodeId===nodeId?'degraded':'healthy', lastSeen:now()})));
    setKeys(p => p.map(k => k.haNode==='primary' ? {...k,haNode:'replica'} : k));
    audit('HAFailover',undefined,'system');
    setCmd(`# HA Failover — replica promoted to primary\nexport HSM_PRIMARY=localhost:9091`);
  },[audit]);

  const exportState = useCallback((): HSMStateSnapshot => ({
    version:'1.0', exportedAt:now(), stateMachine:sm, haNodes:nodes, keys, auditLog,
  }),[sm,keys,nodes,auditLog]);

  const importState = useCallback((snap:HSMStateSnapshot) => {
    if (snap.stateMachine) setSm(snap.stateMachine);
    setKeys(snap.keys); setNodes(snap.haNodes); setAuditLog(snap.auditLog);
    setCmd(`# Imported: ${snap.keys.length} keys, SM: ${snap.stateMachine?.description??'default'}`);
  },[]);

  const loadSM  = useCallback((def:StateMachineDef) => { setSm(def); audit(`LoadSM:${def.description}`); setCmd(`# SM loaded: "${def.description}"`); },[audit]);
  const resetSM = useCallback(() => { setSm(DEFAULT_SM); audit('ResetSM'); setCmd(`# SM reset to NIST SP 800-57`); },[audit]);
  const setCommand = useCallback((cmd:string) => setCmd(cmd), []);

  return { keys, nodes, auditLog, lastCommand, sm, createKey, deleteKey, transition, toggleNodeStatus, failoverNode, exportState, importState, loadSM, resetSM, setCommand };
}
