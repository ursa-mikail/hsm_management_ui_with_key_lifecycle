import { useState } from 'react';
import { useHSMStore } from './hooks/useHSMStore';
import { KeyVault }            from './components/KeyVault';
import { KeyLifecycleView }    from './components/KeyLifecycleView';
import { HAPanel }             from './components/HAPanel';
import { AuditLog }            from './components/AuditLog';
import { CreateKeyModal }      from './components/CreateKeyModal';
import { CommandBar }          from './components/CommandBar';
import { EncryptDecryptPanel } from './components/EncryptDecryptPanel';
import { RPCPanel }            from './components/RPCPanel';
import { Shield, Key, Activity, Server, Terminal, Lock, Download, Upload, Layers } from 'lucide-react';

type Panel = 'vault' | 'lifecycle' | 'ha' | 'audit' | 'crypto' | 'rpc';

export default function App() {
  const store = useHSMStore();

  // Store only keyId — derive live KeyRecord on every render so it's never stale
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);
  const selectedKey = store.keys.find(k => k.keyId === selectedKeyId) ?? null;

  const [activePanel, setActivePanel] = useState<Panel>('vault');
  const [showCreate,  setShowCreate]  = useState(false);

  // Stats derived from live SM (no hardcoded 'active')
  const inFlightKeys = store.keys.filter(k =>
    k.lifecycleState !== store.sm.initial_state &&
    !store.sm.states.find(s => s.name === k.lifecycleState)?.terminal
  ).length;
  const healthyNodes = store.nodes.filter(n => n.status === 'healthy').length;

  function handleExport() {
    const snap = store.exportState();
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `hsm-state-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    store.setCommand('# HSM state exported — includes state machine definition');
  }

  function handleImport() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const snap = JSON.parse(ev.target?.result as string);
          store.importState(snap);
          // Keep selection valid after import
          setSelectedKeyId(id =>
            snap.keys?.find((k: { keyId: string }) => k.keyId === id) ? id : null
          );
        } catch { alert('Invalid HSM state JSON file'); }
      };
      reader.readAsText(file);
    };
    input.click();
  }

  const navItems: { id: Panel; label: string; icon: React.ReactNode; hint: string }[] = [
    { id: 'vault',     label: 'Key Vault',    icon: <Key size={16} />,      hint: 'Manage all HSM keys' },
    { id: 'lifecycle', label: 'Lifecycle',    icon: <Activity size={16} />, hint: 'Key state machine' },
    { id: 'ha',        label: 'HA Cluster',   icon: <Server size={16} />,   hint: 'High availability nodes' },
    { id: 'crypto',    label: 'Encrypt/Sign', icon: <Lock size={16} />,     hint: 'Crypto operations' },
    { id: 'rpc',       label: 'RPC Explorer', icon: <Layers size={16} />,   hint: 'All 9 gRPC operations with PKCS#11 mapping' },
    { id: 'audit',     label: 'Audit Log',    icon: <Terminal size={16} />, hint: 'All operations' },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <Shield size={28} className="logo-icon" />
          <div>
            <div className="logo-title">HSM·AAS</div>
            <div className="logo-sub">Key Management</div>
          </div>
        </div>

        <div className="sidebar-stats">
          <div className="stat-chip">
            <span className="stat-val">{store.keys.length}</span>
            <span className="stat-lbl">Keys</span>
          </div>
          <div className="stat-chip">
            <span className={`stat-val ${inFlightKeys > 0 ? 'green' : ''}`}>{inFlightKeys}</span>
            <span className="stat-lbl">Active</span>
          </div>
          <div className="stat-chip">
            <span className={`stat-val ${healthyNodes === store.nodes.length ? 'green' : 'amber'}`}>
              {healthyNodes}/{store.nodes.length}
            </span>
            <span className="stat-lbl">Nodes</span>
          </div>
        </div>

        <nav className="sidebar-nav">
          {navItems.map(item => (
            <button key={item.id}
              className={`nav-item ${activePanel === item.id ? 'active' : ''}`}
              onClick={() => setActivePanel(item.id)}
              title={item.hint}>
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-actions">
          <button className="action-btn green" onClick={() => setShowCreate(true)}>
            <Key size={14} /> New Key
          </button>
          <button className="action-btn" onClick={handleExport}>
            <Download size={14} /> Export State
          </button>
          <button className="action-btn" onClick={handleImport}>
            <Upload size={14} /> Import State
          </button>
        </div>

        {/* SM pill — click to go to lifecycle editor */}
        <div className="sm-pill" onClick={() => setActivePanel('lifecycle')} title="State machine — click to view">
          <span className="sm-pill-dot" />
          <span className="sm-pill-text">{store.sm.description}</span>
          <span className="sm-pill-count">{store.sm.states.length}s / {store.sm.transitions.length}t</span>
        </div>

        <div className="sidebar-nodes">
          {store.nodes.map(n => (
            <div key={n.nodeId} className="node-pill">
              <span className={`node-dot ${n.status}`} />
              <span className="node-lbl">{n.role === 'primary' ? '★' : '◆'} {n.address}</span>
            </div>
          ))}
        </div>
      </aside>

      <main className="main-area">
        <div className="panel-wrap">
          {activePanel === 'vault' && (
            <KeyVault
              keys={store.keys}
              sm={store.sm}
              onSelect={k => { setSelectedKeyId(k.keyId); setActivePanel('lifecycle'); }}
              onDelete={store.deleteKey}
              setCommand={store.setCommand}
            />
          )}
          {activePanel === 'lifecycle' && (
            <KeyLifecycleView
              keys={store.keys}
              selectedKey={selectedKey}
              onSelectKey={k => setSelectedKeyId(k.keyId)}
              onTransition={store.transition}
              setCommand={store.setCommand}
              sm={store.sm}
            />
          )}
          {activePanel === 'ha' && (
            <HAPanel
              nodes={store.nodes}
              keys={store.keys}
              sm={store.sm}
              onToggle={store.toggleNodeStatus}
              onFailover={store.failoverNode}
              setCommand={store.setCommand}
            />
          )}
          {activePanel === 'crypto' && (
            <EncryptDecryptPanel
              keys={store.keys}
              sm={store.sm}
              setCommand={store.setCommand}
            />
          )}
          {activePanel === 'rpc' && (
            <RPCPanel
              keys={store.keys}
              sm={store.sm}
              setCommand={store.setCommand}
              createKey={store.createKey}
              deleteKey={store.deleteKey}
              transition={store.transition}
              onNavigate={(panel) => setActivePanel(panel as Panel)}
            />
          )}
          {activePanel === 'audit' && (
            <AuditLog entries={store.auditLog} />
          )}
        </div>
        <CommandBar command={store.lastCommand} />
      </main>

      {showCreate && (
        <CreateKeyModal
          onClose={() => setShowCreate(false)}
          onCreate={(label, algo, desc) => {
            const k = store.createKey(label, algo, desc);
            setSelectedKeyId(k.keyId);
            setShowCreate(false);
          }}
        />
      )}

      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  :root {
    --bg:#080c14; --surface:#0d1521; --surface2:#111d2e; --surface3:#162236;
    --border:#1e3048; --border2:#254060;
    --accent:#00e5ff; --green:#00ff88; --amber:#ffaa00; --red:#ff3366; --purple:#a855f7;
    --text:#c8d8e8; --text-dim:#5a7a99; --text-faint:#2a4a6a;
    --mono:'Space Mono',monospace; --sans:'Syne',system-ui,sans-serif;
  }
  body { background:var(--bg); color:var(--text); font-family:var(--sans); overflow:hidden; height:100vh; }
  .app-shell { display:grid; grid-template-columns:222px 1fr; height:100vh; overflow:hidden; }

  /* Sidebar */
  .sidebar { background:var(--surface); border-right:1px solid var(--border); display:flex; flex-direction:column; overflow-y:auto; padding-bottom:8px; }
  .sidebar-logo { display:flex; align-items:center; gap:10px; padding:18px 14px; border-bottom:1px solid var(--border); }
  .logo-icon  { color:var(--accent); flex-shrink:0; }
  .logo-title { font-size:16px; font-weight:800; letter-spacing:.05em; color:#fff; }
  .logo-sub   { font-size:10px; color:var(--text-dim); font-family:var(--mono); }

  .sidebar-stats { display:flex; justify-content:space-around; padding:10px 6px; border-bottom:1px solid var(--border); }
  .stat-chip { display:flex; flex-direction:column; align-items:center; gap:2px; }
  .stat-val  { font-size:18px; font-weight:800; color:var(--text); }
  .stat-val.green { color:var(--green); }
  .stat-val.amber { color:var(--amber); }
  .stat-lbl  { font-size:10px; color:var(--text-dim); font-family:var(--mono); text-transform:uppercase; }

  .sidebar-nav { display:flex; flex-direction:column; gap:2px; padding:10px 7px; flex:1; }
  .nav-item {
    display:flex; align-items:center; gap:8px; padding:8px 10px; border-radius:6px;
    background:transparent; border:none; cursor:pointer;
    color:var(--text-dim); font-family:var(--sans); font-size:13px; font-weight:600;
    transition:all 0.15s; text-align:left;
  }
  .nav-item:hover  { background:var(--surface2); color:var(--text); }
  .nav-item.active { background:var(--surface3); color:var(--accent); border:1px solid var(--border2); }

  .sidebar-actions { display:flex; flex-direction:column; gap:5px; padding:7px; border-top:1px solid var(--border); }
  .action-btn {
    display:flex; align-items:center; gap:6px; justify-content:center;
    padding:7px 10px; border-radius:5px; border:1px solid var(--border2);
    background:var(--surface2); color:var(--text-dim); cursor:pointer;
    font-family:var(--sans); font-size:12px; font-weight:700; transition:all 0.15s;
  }
  .action-btn:hover { border-color:var(--accent); color:var(--accent); }
  .action-btn.green { border-color:var(--green); color:var(--green); }
  .action-btn.green:hover { background:rgba(0,255,136,0.08); }

  /* SM pill */
  .sm-pill {
    display:flex; align-items:center; gap:6px; margin:5px 7px; padding:5px 8px;
    border-radius:5px; background:rgba(168,85,247,0.06); border:1px solid rgba(168,85,247,0.25);
    cursor:pointer; transition:all 0.15s;
  }
  .sm-pill:hover { background:rgba(168,85,247,0.12); border-color:rgba(168,85,247,0.5); }
  .sm-pill-dot  { width:6px; height:6px; border-radius:50%; background:var(--purple); flex-shrink:0; box-shadow:0 0 6px var(--purple); }
  .sm-pill-text { font-size:10px; font-family:var(--mono); color:#c084fc; flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .sm-pill-count{ font-size:9px; font-family:var(--mono); color:var(--text-faint); flex-shrink:0; }

  .sidebar-nodes { display:flex; flex-direction:column; gap:4px; padding:7px; border-top:1px solid var(--border); }
  .node-pill { display:flex; align-items:center; gap:6px; padding:4px 6px; border-radius:4px; background:var(--surface2); }
  .node-dot  { width:7px; height:7px; border-radius:50%; flex-shrink:0; }
  .node-dot.healthy  { background:var(--green); box-shadow:0 0 6px var(--green); }
  .node-dot.degraded { background:var(--amber); box-shadow:0 0 6px var(--amber); }
  .node-dot.offline  { background:var(--red); }
  .node-dot.unknown  { background:var(--text-dim); }
  .node-lbl { font-size:10px; color:var(--text-dim); font-family:var(--mono); }

  /* Main */
  .main-area { display:flex; flex-direction:column; overflow:hidden; }
  .panel-wrap { flex:1; overflow-y:auto; padding:20px; }
`;
