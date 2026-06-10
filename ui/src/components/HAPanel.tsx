import { useState, useEffect, useRef } from 'react';
import type { HANode, KeyRecord, StateMachineDef } from '../types';
import { smColor } from '../types';
import { Server, Zap, AlertTriangle, RefreshCw, ArrowRightLeft, ChevronDown, ChevronRight, Shield, Database, Globe } from 'lucide-react';

interface Props {
  nodes: HANode[];
  keys: KeyRecord[];
  sm: StateMachineDef;
  onToggle: (nodeId: string) => void;
  onFailover: (nodeId: string) => void;
  setCommand: (cmd: string) => void;
}

interface LogLine {
  ts: string;
  level: 'info' | 'warn' | 'error' | 'sync';
  node: string;
  msg: string;
}

const LOG_COLORS: Record<LogLine['level'], string> = {
  info:  '#7dd3fc',
  warn:  '#fbbf24',
  error: '#f87171',
  sync:  '#34d399',
};

function ts() { return new Date().toISOString().replace('T', ' ').slice(0,23); }

const INITIAL_LOGS: LogLine[] = [
  { ts: ts(), level: 'info', node: 'primary',  msg: 'PKCS#11 slot 0 initialized  label=ForKMS  sessions=10' },
  { ts: ts(), level: 'info', node: 'primary',  msg: 'gRPC server listening  addr=:9090  tls=plaintext' },
  { ts: ts(), level: 'info', node: 'replica',  msg: 'PKCS#11 slot 0 initialized  label=ForKMS  sessions=10' },
  { ts: ts(), level: 'info', node: 'replica',  msg: 'gRPC server listening  addr=:9091  tls=plaintext' },
  { ts: ts(), level: 'sync', node: 'primary',  msg: 'SoftHSM2 token volume mounted  path=/var/lib/softhsm/tokens  (shared with replica)' },
  { ts: ts(), level: 'sync', node: 'replica',  msg: 'SoftHSM2 token volume mounted  path=/var/lib/softhsm/tokens  (shared with primary)' },
  { ts: ts(), level: 'info', node: 'gateway',  msg: 'nginx upstream hsm_primary  server=hsm:9090  proto=grpc' },
  { ts: ts(), level: 'info', node: 'gateway',  msg: 'nginx upstream hsm_replica  server=hsm_replica:9091  proto=grpc' },
  { ts: ts(), level: 'info', node: 'gateway',  msg: 'failover config: 502/503/504 → @replica' },
];

export function HAPanel({ nodes, keys, sm, onToggle, onFailover, setCommand }: Props) {
  const [showFailoverConfirm, setShowFailoverConfirm] = useState<string | null>(null);
  const [rotationInProgress, setRotationInProgress] = useState(false);
  const [logs, setLogs] = useState<LogLine[]>(INITIAL_LOGS);
  const [showArchDiagram, setShowArchDiagram] = useState(true);
  const [showMtlsExplainer, setShowMtlsExplainer] = useState(false);
  const [showLogPanel, setShowLogPanel] = useState(true);
  const [syncAnimating, setSyncAnimating] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  const primaryNode = nodes.find(n => n.role === 'primary');
  const replicaNode  = nodes.find(n => n.role === 'replica');
  const healthyCount = nodes.filter(n => n.status === 'healthy').length;
  const haHealthy    = healthyCount === nodes.length;

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs]);

  function addLog(level: LogLine['level'], node: string, msg: string) {
    setLogs(prev => [...prev.slice(-120), { ts: ts(), level, node, msg }]);
  }

  function handleToggle(nodeId: string) {
    const node = nodes.find(n => n.nodeId === nodeId)!;
    const nextStatus = node.status === 'healthy' ? 'degraded' : node.status === 'degraded' ? 'offline' : 'healthy';
    addLog(nextStatus === 'offline' ? 'error' : nextStatus === 'degraded' ? 'warn' : 'info',
      node.role, `node status changed  status=${nextStatus}  prev=${node.status}`);
    if (nextStatus === 'offline') {
      addLog('warn', 'gateway', `upstream ${node.role} unreachable — activating failover route`);
    }
    onToggle(nodeId);
    setCommand(`grpcurl -plaintext ${node.address} grpc.health.v1.Health/Check`);
  }

  function handleFailover(nodeId: string) {
    setRotationInProgress(true);
    const failingNode = nodes.find(n => n.nodeId === nodeId)!;
    const newPrimary  = nodes.find(n => n.nodeId !== nodeId)!;

    addLog('warn', 'gateway', 'initiating HA failover — primary unresponsive');
    setTimeout(() => addLog('sync', 'gateway', `promoting replica → primary  new_primary=${newPrimary.address}`), 300);
    setTimeout(() => addLog('info', newPrimary.role, 'role=PRIMARY  accepting write traffic'), 600);
    setTimeout(() => addLog('info', failingNode.role, 'role=REPLICA  transitioning to standby'), 900);
    setTimeout(() => addLog('warn', 'gateway', 'clients must update HSM_PRIMARY env var  see command bar'), 1000);
    setTimeout(() => {
      addLog('sync', 'gateway', 'failover complete  all keys available on new primary');
      onFailover(nodeId);
      setRotationInProgress(false);
      setShowFailoverConfirm(null);
    }, 1200);

    setCommand(`# HA Failover — replica promoted to primary\nexport HSM_PRIMARY=${newPrimary.address}\nexport HSM_REPLICA=${failingNode.address}`);
  }

  function simulateRotation() {
    setRotationInProgress(true);
    setSyncAnimating(true);

    addLog('info', 'primary', 'key rotation initiated  triggered_by=admin');
    setTimeout(() => addLog('info',  'primary', 'new key generated  keyId=<new_id>  algo=AES-256'), 300);
    setTimeout(() => addLog('sync',  'primary', 'softhsm2 token flush → shared volume  path=/var/lib/softhsm/tokens'), 600);
    setTimeout(() => addLog('sync',  'replica', 'token volume updated — new key object visible  keyId=<new_id>'), 900);
    setTimeout(() => addLog('info',  'primary', 'policy updated  action=kms:Encrypt  keyId=<new_id>'), 1100);
    setTimeout(() => addLog('info',  'primary', 'old key deactivated  keyId=<old_id>  state=deactivated'), 1400);
    setTimeout(() => addLog('sync',  'replica', 'key distribution verified  primary✓  replica✓'), 1700);
    setTimeout(() => {
      addLog('info', 'primary', 'rotation complete — zero downtime');
      setRotationInProgress(false);
      setSyncAnimating(false);
    }, 2000);

    setCommand(`grpcurl -plaintext -H 'user: admin' \\\n  -d '{"keyId":"<KEY_ID>"}' localhost:9090 \\\n  kms.v1.KeyManagementService/RotateKey\n# New key auto-visible on replica via shared SoftHSM2 volume`);
  }

  const keysPerNode = (nodeId: string) => {
    const node = nodes.find(n => n.nodeId === nodeId);
    if (!node) return 0;
    return keys.filter(k => k.haNode === 'both' || k.haNode === node.role).length;
  };

  return (
    <div className="ha-wrap">
      {/* Header */}
      <div className="ha-header">
        <div>
          <h2 className="panel-title">HA Cluster</h2>
          <p className="panel-sub">High Availability — Active/Standby via nginx gRPC failover + shared SoftHSM2 token volume</p>
        </div>
        <div className={`ha-status-badge ${haHealthy ? 'healthy' : 'degraded'}`}>
          {haHealthy ? '● CLUSTER HEALTHY' : '⚠ CLUSTER DEGRADED'}
        </div>
      </div>

      {/* Architecture diagram — collapsible */}
      <div className="section-card">
        <button className="section-toggle" onClick={() => setShowArchDiagram(v => !v)}>
          {showArchDiagram ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
          Architecture Overview
        </button>
        {showArchDiagram && (
          <div className="arch-diagram">
            {/* Client */}
            <div className="arch-row">
              <div className="arch-node client">
                <Globe size={18}/>
                <div className="arch-node-label">Your App / grpcurl</div>
                <div className="arch-node-sub">gRPC client</div>
              </div>
            </div>
            <div className="arch-connector">
              <div className="arch-line"/>
              <div className="arch-line-label">gRPC :8080</div>
            </div>
            {/* Gateway */}
            <div className="arch-row">
              <div className="arch-node gateway">
                <Shield size={18}/>
                <div className="arch-node-label">nginx gateway</div>
                <div className="arch-node-sub">container: hsm_gateway</div>
                <div className="arch-node-detail">Routes /kms.v1.KeyManagementService/ → primary<br/>502/503/504 → failover to replica</div>
              </div>
            </div>
            <div className="arch-connector twin">
              <div className="arch-line-twin">
                <div className="arch-line"/><div className="arch-line-label">:9090</div>
              </div>
              <div className="arch-line-twin">
                <div className="arch-line dashed"/><div className="arch-line-label fallback">fallback :9091</div>
              </div>
            </div>
            {/* HSM nodes */}
            <div className="arch-row twin">
              {nodes.map(node => (
                <div key={node.nodeId} className={`arch-node hsm-node ${node.status}`}>
                  <Server size={18}/>
                  <div className="arch-node-label">{node.role === 'primary' ? '★ Primary' : '◆ Replica'}</div>
                  <div className="arch-node-sub">{node.address}</div>
                  <div className="arch-node-detail">
                    SoftHSM2 PKCS#11<br/>
                    Session pool: 10<br/>
                    CKM_AES_CBC_PAD
                  </div>
                  <div className={`arch-status ${node.status}`}>{node.status}</div>
                </div>
              ))}
            </div>
            <div className="arch-connector">
              <div className="arch-line sync"/>
              <div className="arch-line-label sync-lbl">shared Docker volume  /var/lib/softhsm/tokens  (token state = single source of truth)</div>
            </div>
            {/* Postgres */}
            <div className="arch-row">
              <div className="arch-node db-node">
                <Database size={18}/>
                <div className="arch-node-label">PostgreSQL</div>
                <div className="arch-node-sub">container: hsm_postgres :5432</div>
                <div className="arch-node-detail">Key policies &amp; audit log (JSONB)</div>
              </div>
            </div>

            {/* HA mechanism callout */}
            <div className="arch-callout">
              <div className="ac-title">How HA actually works in this stack</div>
              <div className="ac-grid">
                <div className="ac-item">
                  <div className="ac-icon">📦</div>
                  <div>
                    <div className="ac-head">Shared token volume</div>
                    <div className="ac-body">Both <code>hsm</code> and <code>hsm_replica</code> containers mount <code>softhsm_tokens:/var/lib/softhsm/tokens</code>. When the primary creates or rotates a key, the SoftHSM2 token file is updated on that shared volume, and the replica can read it immediately — no explicit sync protocol needed.</div>
                  </div>
                </div>
                <div className="ac-item">
                  <div className="ac-icon">🔀</div>
                  <div>
                    <div className="ac-head">nginx gRPC failover</div>
                    <div className="ac-body">nginx listens on :8080 and forwards <code>/kms.v1.KeyManagementService/</code> to the primary (<code>grpc_pass grpc://hsm_primary</code>). If it gets a 502/503/504 from the primary, the <code>error_page</code> directive re-routes the same request to <code>@replica</code> transparently — the client never sees the error.</div>
                  </div>
                </div>
                <div className="ac-item">
                  <div className="ac-icon">🗄️</div>
                  <div>
                    <div className="ac-head">PostgreSQL for policy &amp; audit</div>
                    <div className="ac-body">Key policies and audit entries live in Postgres, which both nodes connect to. After failover the new primary reads the same policies without needing a state transfer step.</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* mTLS Explainer */}
      <div className="section-card">
        <button className="section-toggle" onClick={() => setShowMtlsExplainer(v => !v)}>
          {showMtlsExplainer ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
          What is "mTLS replication"? <span className="badge-note">clarification</span>
        </button>
        {showMtlsExplainer && (
          <div className="mtls-explainer">
            <div className="mtls-intro">
              The label <strong>"mTLS replication"</strong> shown on the sync arrow is aspirational labelling — it describes the <em>intended</em> production architecture, not what this demo stack implements today.
            </div>
            <div className="mtls-compare">
              <div className="mtls-col">
                <div className="mtls-col-head this-stack">This demo stack</div>
                <ul className="mtls-list">
                  <li>Both nodes share a single Docker volume for the SoftHSM2 token file. No replication protocol — it's literally the same file on disk.</li>
                  <li>gRPC is plaintext (no TLS) between gateway and nodes — suitable for localhost/Docker networks.</li>
                  <li>Failover is nginx error-page routing — fast, but not consensus-based.</li>
                </ul>
              </div>
              <div className="mtls-col">
                <div className="mtls-col-head production">Production HSM replication (e.g. Thales, AWS CloudHSM)</div>
                <ul className="mtls-list">
                  <li><strong>mTLS</strong> (mutual TLS) means <em>both</em> sides present a certificate. The HSM node and its peer each prove their identity before any key material is exchanged — prevents a rogue node from injecting bogus key objects.</li>
                  <li>Key replication runs over this mTLS channel as an encrypted, authenticated byte stream.</li>
                  <li>A consensus quorum (e.g. 2-of-3 nodes) must acknowledge a key write before it's considered durable.</li>
                  <li>The <code>scripts/create-ca.sh</code> and <code>scripts/create-client-cert.sh</code> in this repo are the foundation — they generate the CA and leaf certs needed to enable mTLS on the gRPC server (see <code>TLSServerOption</code> in <code>hsmaas/server.go</code>).</li>
                </ul>
              </div>
            </div>
            <div className="mtls-enable">
              <div className="mtls-enable-title">To enable mTLS in this stack:</div>
              <pre className="mtls-code">{`# 1. Generate CA + server cert
./scripts/create-ca.sh
./scripts/create-client-cert.sh

# 2. Set env vars in docker-compose.yml for hsm / hsm_replica:
HSMAAS_TLS_CERT_FILE: /app/certs/server.crt
HSMAAS_TLS_KEY_FILE:  /app/certs/server.key
HSMAAS_TLS_CA_FILE:   /app/certs/ca.crt   # enables mTLS (client cert required)

# 3. Clients must present a cert:
grpcurl -cert client.crt -key client.key -cacert ca.crt \\
  -d '{}' localhost:9090 kms.v1.KeyManagementService/ListKeys`}
              </pre>
            </div>
          </div>
        )}
      </div>

      {/* Live node topology */}
      <div className="ha-topology">
        <div className="topo-nodes">
          {nodes.map(node => (
            <div key={node.nodeId} className={`topo-node ${node.status} ${syncAnimating ? 'syncing' : ''}`}>
              <div className="topo-role">{node.role.toUpperCase()}</div>
              <div className="topo-icon">
                <Server size={32}/>
                {node.status === 'healthy' && <span className="topo-pulse"/>}
              </div>
              <div className="topo-addr">{node.address}</div>
              <div className="topo-stat">
                <span className={`status-dot ${node.status}`}/>
                {node.status.toUpperCase()}
              </div>
              <div className="topo-keys">{keysPerNode(node.nodeId)} keys</div>
              {node.lastSeen && (
                <div className="topo-time">Last seen {new Date(node.lastSeen).toLocaleTimeString()}</div>
              )}
              <div className="topo-actions">
                <button className="topo-btn" onClick={() => handleToggle(node.nodeId)}>
                  Cycle Status
                </button>
                {node.role === 'primary' && node.status !== 'healthy' && (
                  <button className="topo-btn danger" onClick={() => setShowFailoverConfirm(node.nodeId)}>
                    <Zap size={12}/> Failover
                  </button>
                )}
              </div>
            </div>
          ))}

          <div className={`topo-link ${syncAnimating ? 'active' : ''}`}>
            <div className="link-line">
              <ArrowRightLeft size={16} className="link-icon"/>
              {syncAnimating && <div className="sync-packet"/>}
            </div>
            <div className="link-label">shared softhsm2 volume</div>
            <div className="link-sublabel">(mTLS in production)</div>
          </div>
        </div>
      </div>

      {/* Rotation demo */}
      <div className="ha-demo-card">
        <div className="demo-title"><RefreshCw size={14}/> Key Rotation Demo (zero-downtime)</div>
        <p className="demo-desc">
          Demonstrates how key rotation is safe across the HA cluster. The new key is written to the shared SoftHSM2 token volume, making it immediately visible to the replica — <strong>before</strong> the old key is deactivated. Watch the log panel below for step-by-step traces.
        </p>
        <div className="demo-steps">
          {['1. Generate new key on primary', '2. Flush token → shared volume', '3. Replica reads updated token', '4. Policy updated → new key', '5. Old key deactivated'].map((s,i,a) => (
            <>
              <div key={s} className="demo-step">{s}</div>
              {i < a.length-1 && <div key={s+'a'} className="demo-arrow">→</div>}
            </>
          ))}
        </div>
        <button className={`demo-btn ${rotationInProgress ? 'spinning' : ''}`} onClick={simulateRotation} disabled={rotationInProgress}>
          {rotationInProgress
            ? <><RefreshCw size={13} className="spin"/> Rotating…</>
            : <><RefreshCw size={13}/> Simulate Key Rotation</>}
        </button>
      </div>

      {/* Live log panel */}
      <div className="section-card">
        <button className="section-toggle" onClick={() => setShowLogPanel(v => !v)}>
          {showLogPanel ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
          Live Event Log  <span className="log-count">{logs.length} entries</span>
        </button>
        {showLogPanel && (
          <div className="log-panel" ref={logRef}>
            {logs.map((l, i) => (
              <div key={i} className="log-line">
                <span className="log-ts">{l.ts}</span>
                <span className="log-level" style={{ color: LOG_COLORS[l.level] }}>{l.level.toUpperCase().padEnd(5)}</span>
                <span className="log-node" style={{ color: l.node === 'primary' ? '#7dd3fc' : l.node === 'replica' ? '#c084fc' : '#94a3b8' }}>[{l.node}]</span>
                <span className="log-msg">{l.msg}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Key distribution matrix */}
      <div className="ha-matrix">
        <div className="matrix-title">Key Distribution Matrix</div>
        <table className="matrix-table">
          <thead>
            <tr>
              <th>Key</th><th>Algorithm</th><th>State</th>
              {nodes.map(n => <th key={n.nodeId}>{n.role === 'primary' ? '★' : '◆'} {n.address}</th>)}
            </tr>
          </thead>
          <tbody>
            {keys.slice(0, 10).map(key => (
              <tr key={key.keyId}>
                <td className="mat-key">{key.label || key.keyId.slice(0,10)+'…'}</td>
                <td className="mat-algo">{key.algorithm}</td>
                <td><span className="mat-state" style={{ color: smColor(sm, key.lifecycleState) }}>{key.lifecycleState}</span></td>
                {nodes.map(n => {
                  const has = key.haNode === 'both' || key.haNode === n.role;
                  return <td key={n.nodeId} className={`mat-cell ${has ? 'has-key' : 'no-key'}`}>{has ? '✓' : '—'}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Failover confirm modal */}
      {showFailoverConfirm && (
        <div className="modal-overlay" onClick={() => setShowFailoverConfirm(null)}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <div className="modal-title" style={{ color: '#ffaa00' }}>
              <AlertTriangle size={18}/> Confirm HA Failover
            </div>
            <p className="modal-desc">This will promote the replica to primary. Update your client config afterwards.</p>
            <div className="modal-ha-note">
              After failover:<br/>
              • Replica becomes primary — serving all traffic<br/>
              • All keys remain accessible (shared token volume)<br/>
              • Update: <code>export HSM_PRIMARY={nodes.find(n => n.nodeId !== showFailoverConfirm)?.address}</code>
            </div>
            <div className="modal-actions">
              <button className="modal-btn cancel" onClick={() => setShowFailoverConfirm(null)}>Cancel</button>
              <button className="modal-btn danger" onClick={() => handleFailover(showFailoverConfirm)}>
                {rotationInProgress ? <><RefreshCw size={13} className="spin"/> Failing over…</> : 'Confirm Failover'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  .ha-wrap { display: flex; flex-direction: column; gap: 14px; }
  .ha-header { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px; }
  .ha-status-badge { padding: 6px 14px; border-radius: 20px; font-size: 12px; font-weight: 700; font-family: var(--mono); letter-spacing: 0.05em; }
  .ha-status-badge.healthy  { background: rgba(0,255,136,0.1); border: 1px solid var(--green); color: var(--green); }
  .ha-status-badge.degraded { background: rgba(255,170,0,0.1); border: 1px solid var(--amber); color: var(--amber); }

  /* Collapsible sections */
  .section-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  .section-toggle {
    width: 100%; display: flex; align-items: center; gap: 8px;
    padding: 12px 16px; background: none; border: none; cursor: pointer;
    font-family: var(--mono); font-size: 12px; font-weight: 700; color: var(--text);
    text-align: left; transition: background 0.15s;
  }
  .section-toggle:hover { background: rgba(255,255,255,0.03); }
  .badge-note { font-size: 10px; padding: 2px 7px; border-radius: 10px; background: rgba(251,191,36,0.12); border: 1px solid #fbbf2444; color: #fbbf24; margin-left: 4px; }
  .log-count  { font-size: 10px; color: var(--text-faint); margin-left: auto; font-weight: 400; }

  /* Architecture diagram */
  .arch-diagram { padding: 20px; display: flex; flex-direction: column; align-items: center; gap: 0; border-top: 1px solid var(--border); }
  .arch-row { display: flex; justify-content: center; gap: 24px; }
  .arch-row.twin { width: 100%; max-width: 560px; justify-content: space-between; }
  .arch-connector { display: flex; flex-direction: column; align-items: center; gap: 2px; margin: 4px 0; }
  .arch-connector.twin { flex-direction: row; gap: 60px; margin: 4px 0; }
  .arch-line-twin { display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .arch-line { width: 2px; height: 24px; background: var(--border2); }
  .arch-line.dashed { background: repeating-linear-gradient(to bottom, var(--border2) 0px, var(--border2) 4px, transparent 4px, transparent 8px); }
  .arch-line.sync   { background: var(--accent); box-shadow: 0 0 8px var(--accent); height: 20px; }
  .arch-line-label  { font-size: 9px; font-family: var(--mono); color: var(--text-faint); }
  .arch-line-label.fallback { color: var(--amber); }
  .sync-lbl { color: var(--accent); font-weight: 700; text-align: center; max-width: 340px; line-height: 1.4; }

  .arch-node {
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    padding: 14px 18px; border-radius: 10px; border: 1px solid var(--border2);
    background: var(--surface2); min-width: 150px; text-align: center;
  }
  .arch-node.client  { border-color: #7dd3fc44; color: #7dd3fc; }
  .arch-node.gateway { border-color: #fbbf2444; color: #fbbf24; }
  .arch-node.hsm-node.healthy  { border-color: #00ff8844; }
  .arch-node.hsm-node.degraded { border-color: #fbbf2444; }
  .arch-node.hsm-node.offline  { border-color: #f8717144; opacity: 0.7; }
  .arch-node.db-node { border-color: #c084fc44; color: #c084fc; }
  .arch-node-label  { font-size: 13px; font-weight: 800; color: var(--text); }
  .arch-node-sub    { font-size: 10px; font-family: var(--mono); color: var(--text-dim); }
  .arch-node-detail { font-size: 10px; color: var(--text-faint); line-height: 1.5; margin-top: 3px; }
  .arch-status      { font-size: 10px; font-family: var(--mono); font-weight: 700; padding: 2px 6px; border-radius: 3px; margin-top: 4px; }
  .arch-status.healthy  { color: var(--green); background: rgba(0,255,136,0.08); }
  .arch-status.degraded { color: var(--amber); background: rgba(255,170,0,0.08); }
  .arch-status.offline  { color: var(--red);   background: rgba(255,51,102,0.08); }

  .arch-callout { width: 100%; margin-top: 16px; background: rgba(0,229,255,0.04); border: 1px solid rgba(0,229,255,0.12); border-radius: 8px; padding: 16px; }
  .ac-title { font-size: 12px; font-weight: 800; color: var(--text); margin-bottom: 12px; }
  .ac-grid  { display: flex; flex-direction: column; gap: 10px; }
  .ac-item  { display: flex; gap: 10px; }
  .ac-icon  { font-size: 16px; flex-shrink: 0; margin-top: 1px; }
  .ac-head  { font-size: 12px; font-weight: 700; color: var(--text); margin-bottom: 3px; }
  .ac-body  { font-size: 11px; color: var(--text-dim); line-height: 1.6; }
  .ac-body code { font-family: var(--mono); color: var(--accent); font-size: 10px; }

  /* mTLS explainer */
  .mtls-explainer { padding: 16px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 14px; }
  .mtls-intro { font-size: 12px; color: var(--text-dim); line-height: 1.6; }
  .mtls-intro strong { color: var(--text); }
  .mtls-intro em     { color: var(--amber); font-style: normal; }
  .mtls-compare { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 700px) { .mtls-compare { grid-template-columns: 1fr; } }
  .mtls-col { background: var(--surface2); border: 1px solid var(--border2); border-radius: 7px; padding: 12px; }
  .mtls-col-head { font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 4px; margin-bottom: 8px; width: fit-content; }
  .mtls-col-head.this-stack  { background: rgba(251,191,36,0.1); color: #fbbf24; }
  .mtls-col-head.production  { background: rgba(0,255,136,0.1);  color: var(--green); }
  .mtls-list { margin: 0; padding: 0 0 0 14px; display: flex; flex-direction: column; gap: 6px; }
  .mtls-list li { font-size: 11px; color: var(--text-dim); line-height: 1.5; }
  .mtls-list li strong { color: var(--text); }
  .mtls-enable { background: rgba(0,0,0,0.3); border-radius: 7px; border: 1px solid var(--border2); padding: 12px; }
  .mtls-enable-title { font-size: 11px; font-weight: 700; color: var(--text-dim); margin-bottom: 8px; font-family: var(--mono); }
  .mtls-code { font-size: 11px; font-family: var(--mono); color: var(--green); white-space: pre; overflow-x: auto; line-height: 1.6; margin: 0; }

  /* Node topology */
  .ha-topology { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 24px; }
  .topo-nodes  { display: flex; align-items: center; justify-content: center; gap: 40px; flex-wrap: wrap; }
  .topo-node {
    background: var(--surface2); border: 1px solid var(--border2); border-radius: 10px; padding: 18px; width: 180px;
    display: flex; flex-direction: column; align-items: center; gap: 8px; transition: all 0.3s; position: relative;
  }
  .topo-node.healthy  { border-color: #00ff8833; }
  .topo-node.degraded { border-color: #ffaa0055; }
  .topo-node.offline  { border-color: #ff336655; opacity: 0.7; }
  .topo-node.syncing  { animation: node-sync 1.2s ease; }
  @keyframes node-sync { 0%, 100% { box-shadow: none; } 50% { box-shadow: 0 0 20px var(--accent); } }
  .topo-role { font-size: 10px; font-family: var(--mono); color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.1em; }
  .topo-icon { position: relative; color: var(--text-dim); }
  .topo-node.healthy .topo-icon  { color: var(--accent); }
  .topo-node.degraded .topo-icon { color: var(--amber); }
  .topo-node.offline  .topo-icon { color: var(--red); }
  .topo-pulse { position: absolute; top: -2px; right: -2px; width: 8px; height: 8px; border-radius: 50%; background: var(--green); animation: tpulse 2s infinite; }
  @keyframes tpulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.5; transform: scale(1.5); } }
  .topo-addr  { font-size: 11px; font-family: var(--mono); color: var(--text-dim); }
  .topo-stat  { display: flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 700; }
  .status-dot { width: 6px; height: 6px; border-radius: 50%; }
  .status-dot.healthy  { background: var(--green); }
  .status-dot.degraded { background: var(--amber); }
  .status-dot.offline  { background: var(--red); }
  .topo-keys { font-size: 12px; color: var(--text); font-weight: 700; }
  .topo-time { font-size: 10px; color: var(--text-faint); font-family: var(--mono); }
  .topo-actions { display: flex; flex-direction: column; gap: 4px; width: 100%; }
  .topo-btn { display: flex; align-items: center; justify-content: center; gap: 5px; padding: 5px 10px; border-radius: 5px; border: 1px solid var(--border2); background: var(--surface); color: var(--text-dim); cursor: pointer; font-family: var(--sans); font-size: 11px; font-weight: 700; transition: all 0.15s; width: 100%; }
  .topo-btn:hover { border-color: var(--accent); color: var(--accent); }
  .topo-btn.danger { border-color: #ff336655; color: #ff8899; }
  .topo-btn.danger:hover { border-color: var(--red); color: var(--red); }
  .topo-link { display: flex; flex-direction: column; align-items: center; gap: 4px; }
  .link-line { position: relative; width: 60px; height: 2px; background: var(--border2); display: flex; align-items: center; justify-content: center; }
  .topo-link.active .link-line { background: var(--accent); box-shadow: 0 0 8px var(--accent); }
  .link-icon { color: var(--text-dim); background: var(--surface); padding: 2px; }
  .topo-link.active .link-icon { color: var(--accent); }
  .link-label    { font-size: 10px; font-family: var(--mono); color: var(--text-faint); }
  .link-sublabel { font-size: 9px; font-family: var(--mono); color: var(--text-faint); opacity: 0.6; }
  .sync-packet { position: absolute; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); animation: sync-move 1.2s linear infinite; }
  @keyframes sync-move { 0% { left: 0; } 100% { left: 100%; } }

  /* Demo card */
  .ha-demo-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 18px; display: flex; flex-direction: column; gap: 10px; }
  .demo-title { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: var(--text); }
  .demo-desc  { font-size: 12px; color: var(--text-dim); line-height: 1.5; }
  .demo-steps { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .demo-step  { font-size: 10px; font-family: var(--mono); padding: 3px 7px; border-radius: 4px; background: var(--surface2); border: 1px solid var(--border2); color: var(--text-dim); }
  .demo-arrow { color: var(--accent); font-size: 12px; }
  .demo-btn { display: flex; align-items: center; gap: 6px; width: fit-content; padding: 8px 16px; border-radius: 6px; border: 1px solid var(--accent); background: rgba(0,229,255,0.08); color: var(--accent); cursor: pointer; font-family: var(--sans); font-size: 13px; font-weight: 700; transition: all 0.15s; }
  .demo-btn:hover:not(:disabled) { background: rgba(0,229,255,0.15); }
  .demo-btn:disabled { opacity: 0.7; cursor: not-allowed; }
  .spin { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }

  /* Log panel */
  .log-panel { height: 240px; overflow-y: auto; padding: 10px 14px; font-family: var(--mono); font-size: 11px; line-height: 1.6; border-top: 1px solid var(--border); background: rgba(0,0,0,0.3); }
  .log-line { display: flex; gap: 8px; align-items: baseline; }
  .log-ts   { color: var(--text-faint); flex-shrink: 0; font-size: 10px; }
  .log-level { flex-shrink: 0; font-weight: 700; font-size: 10px; }
  .log-node { flex-shrink: 0; min-width: 70px; }
  .log-msg  { color: var(--text-dim); word-break: break-all; }

  /* Matrix */
  .ha-matrix { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 18px; }
  .matrix-title { font-size: 12px; font-family: var(--mono); color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 12px; }
  .matrix-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .matrix-table th { text-align: left; padding: 6px 10px; font-size: 10px; font-family: var(--mono); color: var(--text-dim); border-bottom: 1px solid var(--border); text-transform: uppercase; }
  .matrix-table td { padding: 7px 10px; border-bottom: 1px solid var(--border); }
  .mat-key  { font-family: var(--mono); font-weight: 700; color: var(--text); }
  .mat-algo { font-family: var(--mono); font-size: 11px; color: var(--text-dim); }
  .mat-state { font-size: 10px; font-family: var(--mono); padding: 2px 6px; border-radius: 3px; background: var(--surface2); }
  .mat-cell { text-align: center; font-family: var(--mono); }
  .mat-cell.has-key { color: var(--green); font-weight: 700; }
  .mat-cell.no-key  { color: var(--text-faint); }

  /* Modal */
  .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.75); display: flex; align-items: center; justify-content: center; z-index: 100; backdrop-filter: blur(4px); }
  .modal-box { background: var(--surface); border: 1px solid var(--border2); border-radius: 12px; padding: 24px; max-width: 480px; width: 90%; display: flex; flex-direction: column; gap: 14px; box-shadow: 0 20px 60px rgba(0,0,0,0.6); }
  .modal-title { display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; }
  .modal-desc { font-size: 13px; color: var(--text-dim); }
  .modal-ha-note { font-size: 12px; padding: 10px; border-radius: 6px; background: rgba(168,85,247,0.1); border: 1px solid #a855f755; color: #c084fc; line-height: 1.6; }
  .modal-ha-note code { font-family: var(--mono); font-size: 11px; color: var(--accent); }
  .modal-actions { display: flex; gap: 8px; justify-content: flex-end; }
  .modal-btn { padding: 8px 18px; border-radius: 6px; border: 1px solid; cursor: pointer; font-family: var(--sans); font-size: 13px; font-weight: 700; transition: all 0.15s; display: flex; align-items: center; gap: 6px; }
  .modal-btn.cancel { border-color: var(--border2); background: var(--surface2); color: var(--text-dim); }
  .modal-btn.cancel:hover { border-color: var(--text-dim); color: var(--text); }
  .modal-btn.danger { border-color: var(--red); background: rgba(255,51,102,0.1); color: var(--red); }
  .modal-btn.danger:hover { background: rgba(255,51,102,0.2); }
`;
