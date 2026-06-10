import { useState, useEffect, useRef, useCallback } from 'react';
import type { KeyRecord, StateMachineDef, SMTransition, StateName } from '../types';
import { smFrom, smIsTerminal, smColor, smState, smLayout, KEY_ALGORITHM_SPECS } from '../types';
import { AlertTriangle, RotateCcw, ChevronDown, ChevronUp, Upload, Download } from 'lucide-react';

// ─── SVG canvas dimensions ────────────────────────────────────────────────────
const W = 560, H = 380;

// ─── Edge geometry ─────────────────────────────────────────────────────────────
function edgePath(
  fx: number, fy: number,
  tx: number, ty: number,
  isSelf: boolean,
  offset: number,   // lateral offset for parallel edges
): string {
  if (isSelf) {
    // Self-loop arc above the node
    return `M ${fx-18} ${fy-20} C ${fx-50} ${fy-70} ${fx+50} ${fy-70} ${fx+18} ${fy-20}`;
  }
  // Quadratic bezier with offset to separate parallel edges
  const mx = (fx + tx) / 2 + offset * 0.7;
  const my = (fy + ty) / 2 + offset * 0.7;
  return `M ${fx} ${fy} Q ${mx} ${my} ${tx} ${ty}`;
}

// Midpoint of quadratic bezier at t=0.5
function edgeMid(fx:number,fy:number,tx:number,ty:number,isSelf:boolean,offset:number){
  if(isSelf) return {x:fx, y:fy-58};
  const mx=(fx+tx)/2+offset*0.7, my=(fy+ty)/2+offset*0.7;
  return {x:(fx/4+mx/2+tx/4), y:(fy/4+my/2+ty/4)};
}

const REVOCATION_ADVICE = `IMMEDIATE ACTIONS REQUIRED:

1  STOP using this key — all encrypted data is at risk
2  ROTATE — update all services to a new key NOW
3  AUDIT — review all data encrypted with this key
4  NOTIFY — trigger your security incident response
5  REVOKE — any certificates signed by this key
6  CHECK — lateral movement; other keys may be affected
7  RE-ENCRYPT — all sensitive data with the new key
8  DOCUMENT — timeline, scope, root cause for post-mortem`;

// ─────────────────────────────────────────────────────────────────────────────

interface Props {
  keys:         KeyRecord[];
  selectedKey:  KeyRecord | null;
  onSelectKey:  (k: KeyRecord) => void;
  onTransition: (keyId: string, action: string, reason?: string) => void;
  setCommand:   (cmd: string) => void;
  sm:           StateMachineDef;
}

export function KeyLifecycleView({ keys, selectedKey, onSelectKey, onTransition, setCommand, sm }: Props) {
  // ── state ─────────────────────────────────────────────────────────────────
  const [hoveredState,  setHoveredState]  = useState<StateName|null>(null);
  const [hoveredTx,     setHoveredTx]     = useState<string|null>(null);      // tx.id
  const [activeTxId,    setActiveTxId]    = useState<string|null>(null);      // animating
  const [confirm,       setConfirm]       = useState<SMTransition|null>(null);
  const [reasonInput,   setReasonInput]   = useState('');
  const [showRevoke,    setShowRevoke]    = useState(false);
  const [showHistory,   setShowHistory]   = useState(false);
  const [showSMEditor,  setShowSMEditor]  = useState(false);
  const animTimerRef = useRef<ReturnType<typeof setTimeout>|null>(null);

  // Auto-select first key
  useEffect(() => {
    if (!selectedKey && keys.length > 0) onSelectKey(keys[0]);
  }, [keys.length]); // eslint-disable-line

  const key = selectedKey ?? keys[0];
  if (!key) return <div className="lc-empty">No keys in vault. Create a key first.</div>;

  const curState  = key.lifecycleState;
  const curColor  = smColor(sm, curState);
  const curSt     = smState(sm, curState);
  const allowedTx = smFrom(sm, curState);
  const isTerminal= smIsTerminal(sm, curState);
  const spec      = KEY_ALGORITHM_SPECS.find(s => s.algorithm === key.algorithm);

  // Compute layout from the live SM
  const layout = smLayout(sm, W, H);

  // Build indexed transitions so parallel edges can be offset
  // Group edges by (from,to) pair to assign offsets
  const edgesByPair = new Map<string, SMTransition[]>();
  for (const tx of sm.transitions) {
    const key2 = `${tx.from}→${tx.to}`;
    if (!edgesByPair.has(key2)) edgesByPair.set(key2, []);
    edgesByPair.get(key2)!.push(tx);
  }

  function getEdgeOffset(tx: SMTransition): number {
    const key2 = `${tx.from}→${tx.to}`;
    const group = edgesByPair.get(key2) ?? [];
    if (group.length <= 1) return 0;
    const i = group.indexOf(tx);
    return (i - (group.length-1)/2) * 18;
  }

  // ── Trigger transition ─────────────────────────────────────────────────────
  function fire(tx: SMTransition, reason='') {
    // Animate the edge
    if (animTimerRef.current) clearTimeout(animTimerRef.current);
    setActiveTxId(tx.id);
    animTimerRef.current = setTimeout(() => setActiveTxId(null), 900);

    onTransition(key.keyId, tx.action, reason);

    // Show revocation advice for dangerous terminal transitions
    const toSt = smState(sm, tx.to);
    if (tx.dangerous && toSt?.terminal) setShowRevoke(true);

    const grpcOp = tx.special==='rotate' ? 'RotateKey'
                 : tx.action==='destroy'  ? 'DeleteKey'
                 : tx.action==='activate' ? 'SetPolicy'
                 : 'GetKey';
    setCommand(`grpcurl -plaintext -H 'user: admin' -d '{"keyId":"${key.keyId}"}' localhost:9090 kms.v1.KeyManagementService/${grpcOp}`);
    setConfirm(null);
  }

  function clickTx(tx: SMTransition) {
    if (tx.dangerous || tx.special === 'rotate') {
      setConfirm(tx); setReasonInput('');
    } else {
      fire(tx);
    }
  }

  // ── Node radius ────────────────────────────────────────────────────────────
  const NRX = 52, NRY = 20;

  // Compute edge endpoint on node ellipse boundary
  function ellipseEdgePoint(cx:number,cy:number,tx2:number,ty2:number) {
    const dx=tx2-cx, dy=ty2-cy, len=Math.hypot(dx,dy)||1;
    const t = Math.min(
      Math.abs(NRX*dy)/Math.abs(dy*NRX||1),
      Math.abs(NRY*dx)/Math.abs(dx*NRY||1)
    );
    // Parametric ellipse edge: find angle
    const angle = Math.atan2(dy,dx);
    const ex = cx + NRX*Math.cos(angle);
    const ey = cy + NRY*Math.sin(angle);
    return {x:ex, y:ey};
  }

  function getEdgePoints(tx: SMTransition) {
    const fp = layout.get(tx.from), tp = layout.get(tx.to);
    if (!fp || !tp) return null;
    if (tx.from === tx.to) return {fx:fp.x,fy:fp.y,tx2:fp.x,ty2:fp.y,isSelf:true};
    const from_ep = ellipseEdgePoint(fp.x,fp.y,tp.x,tp.y);
    const to_ep   = ellipseEdgePoint(tp.x,tp.y,fp.x,fp.y);
    return {fx:from_ep.x,fy:from_ep.y,tx2:to_ep.x,ty2:to_ep.y,isSelf:false};
  }

  return (
    <div className="lcv-root">
      {/* ── Top bar ── */}
      <div className="lcv-topbar">
        <div className="lcv-title-group">
          <h2 className="panel-title">Key Lifecycle</h2>
          <span className="lcv-sm-badge" onClick={() => setShowSMEditor(v => !v)}>
            {sm.description} · {sm.states.length}s / {sm.transitions.length}t
          </span>
        </div>
        <select className="key-selector"
          value={key.keyId}
          onChange={e => { const k=keys.find(k=>k.keyId===e.target.value); if(k) onSelectKey(k); }}>
          {keys.map(k => (
            <option key={k.keyId} value={k.keyId}>
              {k.label||k.keyId.slice(0,12)} · {k.lifecycleState}
            </option>
          ))}
        </select>
      </div>

      {/* ── SM Editor toggle ── */}
      {showSMEditor && (
        <SMEditorInline sm={sm} />
      )}

      {/* ── Main area: diagram + sidebar ── */}
      <div className="lcv-body">

        {/* ═══ FLOW DIAGRAM ═══ */}
        <div className="diagram-card">
          <svg viewBox={`0 0 ${W} ${H}`} className="diagram-svg">
            <defs>
              {/* Arrow markers per colour */}
              {['dim','cyan','green','red','purple','amber'].map(id => {
                const col = id==='dim'?'#1e3048':id==='cyan'?'#00e5ff':id==='green'?'#00ff88':id==='red'?'#ff3366':id==='purple'?'#a855f7':'#ffaa00';
                return (
                  <marker key={id} id={`arr-${id}`} markerWidth="7" markerHeight="5" refX="6" refY="2.5" orient="auto">
                    <polygon points="0 0,7 2.5,0 5" fill={col}/>
                  </marker>
                );
              })}
              <filter id="glow-strong" x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="5" result="b"/>
                <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
              <filter id="glow-soft" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="3" result="b"/>
                <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
            </defs>

            {/* ── Edges ── */}
            {sm.transitions.filter(tx => tx.from !== tx.to).map(tx => {
              const pts = getEdgePoints(tx);
              if (!pts || pts.isSelf) return null;
              const offset = getEdgeOffset(tx);
              const path   = edgePath(pts.fx,pts.fy,pts.tx2,pts.ty2,false,offset);
              const mid    = edgeMid(pts.fx,pts.fy,pts.tx2,pts.ty2,false,offset);

              const isAvailable = tx.from===curState && allowedTx.some(a=>a.id===tx.id);
              const isActive    = tx.id===activeTxId;
              const isHov       = tx.id===hoveredTx;

              const strokeCol = isActive  ? smColor(sm,tx.to)
                               : isAvailable && tx.dangerous ? '#ff3366'
                               : isAvailable && tx.special==='rotate' ? '#a855f7'
                               : isAvailable ? '#00e5ff'
                               : '#1e3048';
              const markId    = isActive||isAvailable
                ? (tx.dangerous?'arr-red':tx.special==='rotate'?'arr-purple':'arr-cyan')
                : 'arr-dim';
              const sw        = isActive ? 2.5 : isAvailable ? (isHov?2.2:1.6) : 0.6;
              const opacity   = isAvailable||isActive ? 1 : 0.22;

              return (
                <g key={tx.id}
                  style={{cursor: isAvailable?'pointer':'default'}}
                  onMouseEnter={()=>{ if(isAvailable) setHoveredTx(tx.id); }}
                  onMouseLeave={()=>setHoveredTx(null)}
                  onClick={()=>{ if(isAvailable) clickTx(tx); }}>
                  {/* Wider invisible hit area */}
                  <path d={path} fill="none" stroke="transparent" strokeWidth="16"/>
                  {/* Visible edge */}
                  <path d={path} fill="none"
                    stroke={strokeCol} strokeWidth={sw}
                    strokeDasharray={isAvailable && !isActive ? '6 3' : undefined}
                    markerEnd={`url(#${markId})`}
                    opacity={opacity}
                    filter={isActive ? 'url(#glow-soft)' : undefined}
                  />
                  {/* Animated flow dot */}
                  {isActive && (
                    <circle r="4" fill={smColor(sm,tx.to)} filter="url(#glow-soft)">
                      <animateMotion dur="0.7s" fill="freeze" path={path}/>
                    </circle>
                  )}
                  {/* Action label on hover */}
                  {(isHov || isActive) && (
                    <g>
                      <rect x={mid.x-24} y={mid.y-9} width={48} height={15} rx={4}
                        fill="#080c14" stroke={strokeCol} strokeWidth="0.8" opacity="0.95"/>
                      <text x={mid.x} y={mid.y+2} textAnchor="middle"
                        fontSize="8" fontWeight="700" fontFamily="Space Mono,monospace"
                        fill={strokeCol}>{tx.action}</text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Self-loop edges */}
            {sm.transitions.filter(tx => tx.from === tx.to).map(tx => {
              const fp = layout.get(tx.from);
              if (!fp) return null;
              const isAvailable = tx.from===curState && allowedTx.some(a=>a.id===tx.id);
              const isActive    = tx.id===activeTxId;
              const isHov       = tx.id===hoveredTx;
              const path        = edgePath(fp.x,fp.y,fp.x,fp.y,true,0);
              const col         = isActive||isAvailable ? '#a855f7' : '#1e3048';
              const sw          = isActive ? 2.5 : isAvailable ? (isHov?2.2:1.6) : 0.6;
              const opacity     = isAvailable||isActive ? 1 : 0.22;

              return (
                <g key={tx.id}
                  style={{cursor:isAvailable?'pointer':'default'}}
                  onMouseEnter={()=>{ if(isAvailable) setHoveredTx(tx.id); }}
                  onMouseLeave={()=>setHoveredTx(null)}
                  onClick={()=>{ if(isAvailable) clickTx(tx); }}>
                  <path d={path} fill="none" stroke="transparent" strokeWidth="14"/>
                  <path d={path} fill="none" stroke={col} strokeWidth={sw}
                    strokeDasharray={isAvailable && !isActive ? '5 3' : undefined}
                    markerEnd={`url(#arr-purple)`} opacity={opacity}/>
                  {isActive && (
                    <circle r="4" fill="#a855f7" filter="url(#glow-soft)">
                      <animateMotion dur="0.7s" fill="freeze" path={path}/>
                    </circle>
                  )}
                  {(isHov||isActive) && (
                    <g>
                      <rect x={fp.x-24} y={fp.y-76} width={48} height={15} rx={4}
                        fill="#080c14" stroke={col} strokeWidth="0.8" opacity="0.95"/>
                      <text x={fp.x} y={fp.y-65} textAnchor="middle"
                        fontSize="8" fontWeight="700" fontFamily="Space Mono,monospace"
                        fill={col}>{tx.action}</text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* ── State nodes ── */}
            {sm.states.map(state => {
              const pos     = layout.get(state.name);
              if (!pos) return null;
              const col     = smColor(sm, state.name);
              const isCur   = state.name === curState;
              const isHov   = hoveredState === state.name;
              const isTerm  = state.terminal === true;
              const isReach = allowedTx.some(t => t.to === state.name);
              // Is this node involved in active animation?
              const activeTx = sm.transitions.find(t=>t.id===activeTxId);
              const isAnimTo = activeTx?.to === state.name;
              const isAnimFrom = activeTx?.from === state.name;

              const fill      = isCur ? col+'30' : isHov ? col+'15' : '#0a1420';
              const stroke    = isCur ? col : isHov ? col+'cc' : isReach ? col+'55' : '#1e3048';
              const sw        = isCur ? 2.5 : isHov ? 1.8 : isReach ? 1.2 : 0.8;
              const textFill  = isCur ? col : isHov ? col+'cc' : isReach ? col+'99' : '#2a4060';
              const filter    = (isCur||isAnimTo) ? 'url(#glow-soft)' : undefined;

              return (
                <g key={state.name}
                  onMouseEnter={()=>setHoveredState(state.name)}
                  onMouseLeave={()=>setHoveredState(null)}
                  style={{cursor: isReach && !isCur ? 'default' : 'default'}}>

                  {/* Pulse ring on current state */}
                  {isCur && (
                    <ellipse cx={pos.x} cy={pos.y} rx={NRX+8} ry={NRY+8}
                      fill="none" stroke={col} strokeWidth="1" opacity="0.3">
                      <animate attributeName="opacity" values="0.4;0.1;0.4" dur="2.5s" repeatCount="indefinite"/>
                      <animate attributeName="rx" values={`${NRX+5};${NRX+12};${NRX+5}`} dur="2.5s" repeatCount="indefinite"/>
                      <animate attributeName="ry" values={`${NRY+5};${NRY+12};${NRY+5}`} dur="2.5s" repeatCount="indefinite"/>
                    </ellipse>
                  )}

                  {/* Flash ring when transitioning TO this state */}
                  {isAnimTo && (
                    <ellipse cx={pos.x} cy={pos.y} rx={NRX+4} ry={NRY+4}
                      fill="none" stroke={col} strokeWidth="2" opacity="0.8">
                      <animate attributeName="opacity" values="0.8;0" dur="0.8s" fill="freeze"/>
                    </ellipse>
                  )}

                  <ellipse cx={pos.x} cy={pos.y} rx={NRX} ry={NRY}
                    fill={fill} stroke={stroke} strokeWidth={sw}
                    strokeDasharray={isTerm && !isCur ? '5,3' : undefined}
                    filter={filter}/>

                  <text x={pos.x} y={pos.y-3} textAnchor="middle"
                    fontSize={isCur ? 10 : 9} fontWeight="800"
                    fontFamily="Space Mono,monospace" fill={textFill}>
                    {(state.label ?? state.name).toUpperCase()}
                  </text>
                  {isCur && (
                    <text x={pos.x} y={pos.y+10} textAnchor="middle"
                      fontSize="7" fontFamily="Space Mono,monospace"
                      fill={col+'aa'}>● CURRENT</text>
                  )}
                  {isTerm && !isCur && (
                    <text x={pos.x} y={pos.y+10} textAnchor="middle"
                      fontSize="7" fontFamily="Space Mono,monospace"
                      fill="#2a4060">⊗ terminal</text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Hover tooltip */}
          {(hoveredState || hoveredTx) && (
            <div className="diagram-tooltip">
              {hoveredState && (() => {
                const s = smState(sm, hoveredState);
                const col = smColor(sm, hoveredState);
                const txs = smFrom(sm, hoveredState);
                return (
                  <>
                    <div className="dt-name" style={{color:col}}>{(s?.label??hoveredState).toUpperCase()}</div>
                    {s?.sublabel && <div className="dt-sub">{s.sublabel}</div>}
                    {txs.length > 0 && (
                      <div className="dt-txs">{txs.map(t=>(
                        <span key={t.id} className="dt-tx-chip"
                          style={{borderColor:smColor(sm,t.to)+'66',color:smColor(sm,t.to)}}>
                          {t.action} →
                        </span>
                      ))}</div>
                    )}
                  </>
                );
              })()}
              {hoveredTx && (() => {
                const tx = sm.transitions.find(t=>t.id===hoveredTx);
                if (!tx) return null;
                const col = tx.dangerous?'#ff3366':tx.special==='rotate'?'#a855f7':'#00e5ff';
                return (
                  <>
                    <div className="dt-name" style={{color:col}}>{tx.action.toUpperCase()}</div>
                    <div className="dt-sub">{tx.description}</div>
                    <div className="dt-sub" style={{color:'#5a7a99'}}>
                      {tx.from} → {tx.to}
                    </div>
                    {tx.dangerous && <div className="dt-warn">⚠ Dangerous — requires confirmation</div>}
                    <div className="dt-cta">Click to execute</div>
                  </>
                );
              })()}
            </div>
          )}

          {/* Legend */}
          <div className="diagram-legend">
            <span className="leg-item"><span className="leg-line" style={{borderColor:'#00e5ff'}}/> available</span>
            <span className="leg-item"><span className="leg-line" style={{borderColor:'#ff3366'}}/> dangerous</span>
            <span className="leg-item"><span className="leg-line" style={{borderColor:'#a855f7'}}/> rotate</span>
            <span className="leg-item"><span className="leg-line" style={{borderColor:'#1e3048'}}/> locked</span>
          </div>
        </div>

        {/* ═══ SIDEBAR ═══ */}
        <div className="lcv-sidebar">

          {/* Current state badge */}
          <div className="state-badge-card" style={{borderColor:curColor}}>
            <div className="sbc-label">Current State</div>
            <div className="sbc-name" style={{color:curColor}}>
              {(curSt?.label ?? curState).toUpperCase()}
            </div>
            {curSt?.sublabel && <div className="sbc-sub">{curSt.sublabel}</div>}
            <div className="sbc-key">{key.label || key.keyId.slice(0,12)}</div>
            <div className="sbc-algo">{key.algorithm}</div>
            {spec && (
              <div className="sbc-meta">
                <span className={`nist-badge nist-${spec.nistLevel}`}>NIST {spec.nistLevel}</span>
                {spec.quantum==='safe' && <span className="pq-safe">PQ✓</span>}
                {spec.quantum==='vulnerable' && <span className="pq-vuln">PQ✗</span>}
              </div>
            )}
            {isTerminal && <div className="sbc-terminal">⊗ Terminal — no further transitions</div>}
          </div>

          {/* Action buttons */}
          <div className="actions-card">
            <div className="actions-title">
              {isTerminal ? 'No Actions Available' : `${allowedTx.length} Available Action${allowedTx.length!==1?'s':''}`}
            </div>

            {allowedTx.length === 0 && (
              <div className="no-actions">
                This key has reached a terminal state.
                No further transitions are possible.
              </div>
            )}

            {allowedTx.map(tx => {
              const toCol  = smColor(sm, tx.to);
              const isDang = tx.dangerous;
              const isRot  = tx.special === 'rotate';
              return (
                <button
                  key={tx.id}
                  className={`action-btn-lg ${isDang?'danger':isRot?'rotate':'normal'}`}
                  onClick={() => clickTx(tx)}
                  onMouseEnter={() => setHoveredTx(tx.id)}
                  onMouseLeave={() => setHoveredTx(null)}
                >
                  <div className="abl-top">
                    <span className="abl-action">
                      {isDang && <AlertTriangle size={12}/>}
                      {isRot  && <RotateCcw size={12}/>}
                      {tx.action.toUpperCase()}
                    </span>
                    <span className="abl-arrow" style={{color:toCol}}>
                      → {(smState(sm,tx.to)?.label ?? tx.to).toUpperCase()}
                    </span>
                  </div>
                  <div className="abl-desc">{tx.description}</div>
                </button>
              );
            })}
          </div>

          {/* History toggle */}
          {key.history.length > 0 && (
            <div className="history-card">
              <button className="history-toggle" onClick={()=>setShowHistory(v=>!v)}>
                <span>History ({key.history.length})</span>
                {showHistory ? <ChevronUp size={13}/> : <ChevronDown size={13}/>}
              </button>
              {showHistory && (
                <div className="history-list">
                  {[...key.history].reverse().map((ev, i) => {
                    const col = smColor(sm, ev.toState);
                    return (
                      <div key={i} className="hist-row">
                        <span className="hist-dot" style={{color:col}}>●</span>
                        <span className="hist-action">{ev.action}</span>
                        <span className="hist-path">{ev.fromState}→{ev.toState}</span>
                        <span className="hist-time">{new Date(ev.timestamp).toLocaleTimeString()}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Confirm modal ── */}
      {confirm && (
        <div className="modal-overlay" onClick={()=>setConfirm(null)}>
          <div className="modal-box" onClick={e=>e.stopPropagation()}>
            <div className="modal-title"
              style={{color:confirm.dangerous?'#ff3366':confirm.special==='rotate'?'#a855f7':'#00e5ff'}}>
              {confirm.dangerous && <AlertTriangle size={18}/>}
              {confirm.special==='rotate' && <RotateCcw size={18}/>}
              {confirm.action.toUpperCase()}
            </div>
            <div className="modal-desc">{confirm.description}</div>
            {confirm.special==='rotate' && (
              <div className="modal-note purple">
                🔄 <strong>Zero-downtime rotation:</strong> new key is generated and synced to both HA nodes
                before the old key is deactivated.
              </div>
            )}
            {confirm.dangerous && (
              <div className="modal-note red">
                ⚠ Irreversible — key moves to{' '}
                <strong style={{color:smColor(sm,confirm.to)}}>
                  {(smState(sm,confirm.to)?.label??confirm.to).toUpperCase()}
                </strong>
              </div>
            )}
            <input className="modal-input" placeholder="Reason (optional)"
              value={reasonInput} onChange={e=>setReasonInput(e.target.value)} autoFocus/>
            <div className="modal-actions">
              <button className="mbtn cancel" onClick={()=>setConfirm(null)}>Cancel</button>
              <button className={`mbtn ${confirm.dangerous?'danger':'primary'}`}
                onClick={()=>fire(confirm,reasonInput)}>
                Confirm {confirm.action}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Revocation advice ── */}
      {showRevoke && (
        <div className="modal-overlay" onClick={()=>setShowRevoke(false)}>
          <div className="modal-box wide" onClick={e=>e.stopPropagation()}>
            <div className="modal-title" style={{color:'#ff0000'}}>
              <AlertTriangle size={20}/> KEY COMPROMISED
            </div>
            <pre className="revoke-text">{REVOCATION_ADVICE}</pre>
            <button className="mbtn danger" onClick={()=>setShowRevoke(false)}>
              I understand — close
            </button>
          </div>
        </div>
      )}

      <style>{CSS}</style>
    </div>
  );
}

// ── Inline SM info (read-only summary, links to upload/download) ──────────────
function SMEditorInline({ sm }: { sm: StateMachineDef }) {
  function downloadSM() {
    const blob = new Blob([JSON.stringify(sm,null,2)],{type:'application/json'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'statemachine.json'; a.click();
  }
  return (
    <div className="sme-inline">
      <div className="sme-inline-header">
        <span className="sme-inline-title">{sm.description}</span>
        <button className="sme-dl-btn" onClick={downloadSM}>
          <Download size={12}/> Download JSON
        </button>
      </div>
      <div className="sme-states">
        {sm.states.map(s => (
          <div key={s.name} className="sme-state-chip"
            style={{borderColor:smColor(sm,s.name)+'66',color:smColor(sm,s.name)}}>
            {s.terminal?'⊗ ':''}
            {s.label??s.name}
          </div>
        ))}
      </div>
      <div className="sme-hint">
        Edit the JSON and re-import via sidebar "Import State" to change the state machine.
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
const CSS = `
  .lcv-root { display:flex; flex-direction:column; gap:12px; height:100%; }

  .lcv-topbar { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; }
  .lcv-title-group { display:flex; align-items:baseline; gap:12px; flex-wrap:wrap; }
  .panel-title { font-size:22px; font-weight:800; color:#fff; }
  .lcv-sm-badge {
    font-size:11px; font-family:var(--mono); color:#a855f7;
    padding:3px 8px; border-radius:4px; background:rgba(168,85,247,0.1);
    border:1px solid rgba(168,85,247,0.3); cursor:pointer;
    transition:all 0.15s;
  }
  .lcv-sm-badge:hover { background:rgba(168,85,247,0.2); }

  .key-selector {
    background:var(--surface); border:1px solid var(--border2);
    color:var(--text); padding:6px 10px; border-radius:6px;
    font-family:var(--mono); font-size:12px; cursor:pointer; max-width:300px;
  }

  /* ── Main layout ── */
  .lcv-body { display:grid; grid-template-columns:1fr 260px; gap:12px; align-items:start; }
  @media(max-width:900px){ .lcv-body{ grid-template-columns:1fr; } }

  /* ── Diagram card ── */
  .diagram-card {
    background:var(--surface); border:1px solid var(--border);
    border-radius:12px; padding:12px; position:relative; overflow:hidden;
  }
  .diagram-svg { width:100%; height:auto; display:block; }

  /* Hover tooltip */
  .diagram-tooltip {
    position:absolute; bottom:44px; left:14px;
    background:#050a10; border:1px solid var(--border2);
    border-radius:8px; padding:10px 14px; max-width:220px;
    display:flex; flex-direction:column; gap:4px;
    pointer-events:none; z-index:10;
    box-shadow:0 8px 24px rgba(0,0,0,0.5);
  }
  .dt-name { font-size:13px; font-weight:800; font-family:var(--mono); }
  .dt-sub  { font-size:11px; color:var(--text-dim); }
  .dt-txs  { display:flex; gap:4px; flex-wrap:wrap; margin-top:2px; }
  .dt-tx-chip { font-size:10px; padding:2px 6px; border-radius:4px; border:1px solid; font-family:var(--mono); }
  .dt-warn { font-size:10px; color:#ff8899; }
  .dt-cta  { font-size:10px; color:var(--accent); font-family:var(--mono); margin-top:2px; }

  /* Legend */
  .diagram-legend {
    display:flex; gap:14px; padding-top:8px;
    border-top:1px solid var(--border); flex-wrap:wrap;
  }
  .leg-item { display:flex; align-items:center; gap:5px; font-size:10px; color:var(--text-dim); font-family:var(--mono); }
  .leg-line { display:inline-block; width:20px; height:0; border-top:1.5px dashed; }

  /* ── SM inline editor ── */
  .sme-inline {
    background:rgba(168,85,247,0.05); border:1px solid rgba(168,85,247,0.2);
    border-radius:8px; padding:12px; display:flex; flex-direction:column; gap:8px;
  }
  .sme-inline-header { display:flex; justify-content:space-between; align-items:center; }
  .sme-inline-title { font-size:13px; font-weight:700; color:#c084fc; }
  .sme-dl-btn {
    display:flex; align-items:center; gap:5px; padding:5px 10px;
    border-radius:5px; border:1px solid rgba(168,85,247,0.4);
    background:rgba(168,85,247,0.1); color:#c084fc; cursor:pointer;
    font-family:var(--sans); font-size:11px; font-weight:700; transition:all 0.15s;
  }
  .sme-dl-btn:hover { background:rgba(168,85,247,0.2); }
  .sme-states { display:flex; gap:5px; flex-wrap:wrap; }
  .sme-state-chip { font-size:10px; padding:2px 8px; border-radius:4px; border:1px solid; font-family:var(--mono); }
  .sme-hint { font-size:11px; color:var(--text-dim); font-style:italic; }

  /* ── Sidebar ── */
  .lcv-sidebar { display:flex; flex-direction:column; gap:10px; }

  /* State badge */
  .state-badge-card {
    background:var(--surface); border:1px solid; border-radius:10px; padding:14px;
    display:flex; flex-direction:column; gap:5px;
  }
  .sbc-label   { font-size:9px; font-family:var(--mono); color:var(--text-dim); text-transform:uppercase; letter-spacing:.12em; }
  .sbc-name    { font-size:26px; font-weight:800; letter-spacing:.04em; line-height:1.1; }
  .sbc-sub     { font-size:11px; color:var(--text-dim); }
  .sbc-key     { font-size:13px; font-weight:700; color:#fff; margin-top:4px; }
  .sbc-algo    { font-size:11px; font-family:var(--mono); color:var(--text-dim); }
  .sbc-meta    { display:flex; gap:5px; flex-wrap:wrap; margin-top:4px; }
  .sbc-terminal{ font-size:10px; color:var(--red); padding:4px 8px; border-radius:4px; background:rgba(255,51,102,0.08); border:1px solid rgba(255,51,102,0.2); margin-top:4px; }
  .nist-badge  { font-size:9px; font-weight:700; padding:2px 6px; border-radius:3px; font-family:var(--mono); }
  .nist-L1{background:#ff336622;color:#ff3366} .nist-L2{background:#ff660022;color:#ff6600}
  .nist-L3{background:#ffaa0022;color:#ffaa00} .nist-L4{background:#00aaff22;color:#00aaff}
  .nist-L5{background:#00ff8822;color:#00ff88}
  .pq-safe { font-size:9px; font-weight:700; padding:2px 6px; border-radius:3px; background:#00ff8815; color:#00ff88; font-family:var(--mono); }
  .pq-vuln { font-size:9px; font-weight:700; padding:2px 6px; border-radius:3px; background:#ffaa0015; color:#ffaa00; font-family:var(--mono); }

  /* Actions card */
  .actions-card {
    background:var(--surface); border:1px solid var(--border);
    border-radius:10px; padding:12px; display:flex; flex-direction:column; gap:6px;
  }
  .actions-title { font-size:10px; font-family:var(--mono); color:var(--text-dim); text-transform:uppercase; letter-spacing:.08em; margin-bottom:2px; }
  .no-actions { font-size:12px; color:var(--text-faint); font-style:italic; padding:6px 0; }

  .action-btn-lg {
    width:100%; padding:10px 12px; border-radius:7px; border:1px solid;
    background:var(--surface2); cursor:pointer; text-align:left;
    transition:all 0.12s; display:flex; flex-direction:column; gap:3px;
  }
  .action-btn-lg.normal { border-color:var(--border2); }
  .action-btn-lg.normal:hover { border-color:var(--accent); background:rgba(0,229,255,0.06); transform:translateX(2px); }
  .action-btn-lg.danger { border-color:#ff336644; }
  .action-btn-lg.danger:hover { border-color:var(--red); background:rgba(255,51,102,0.07); transform:translateX(2px); }
  .action-btn-lg.rotate { border-color:#a855f744; }
  .action-btn-lg.rotate:hover { border-color:var(--purple); background:rgba(168,85,247,0.07); transform:translateX(2px); }

  .abl-top   { display:flex; justify-content:space-between; align-items:center; }
  .abl-action{ display:flex; align-items:center; gap:5px; font-size:12px; font-weight:800; color:#fff; }
  .action-btn-lg.danger .abl-action { color:#ff8899; }
  .action-btn-lg.rotate .abl-action { color:#c084fc; }
  .abl-arrow { font-size:10px; font-family:var(--mono); font-weight:700; }
  .abl-desc  { font-size:10px; color:var(--text-faint); }

  /* History */
  .history-card { background:var(--surface); border:1px solid var(--border); border-radius:10px; overflow:hidden; }
  .history-toggle {
    width:100%; display:flex; justify-content:space-between; align-items:center;
    padding:10px 12px; background:transparent; border:none; cursor:pointer;
    font-family:var(--sans); font-size:11px; font-weight:700; color:var(--text-dim);
    transition:color 0.15s;
  }
  .history-toggle:hover { color:var(--text); }
  .history-list { display:flex; flex-direction:column; gap:0; border-top:1px solid var(--border); }
  .hist-row {
    display:grid; grid-template-columns:12px 70px 1fr auto;
    gap:5px; align-items:center;
    padding:6px 12px; font-size:10px; font-family:var(--mono);
    border-bottom:1px solid var(--border);
  }
  .hist-row:last-child { border-bottom:none; }
  .hist-dot    { font-size:7px; }
  .hist-action { color:var(--text); font-weight:700; }
  .hist-path   { color:var(--text-dim); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .hist-time   { color:var(--text-faint); }

  /* Modals */
  .modal-overlay { position:fixed; inset:0; background:rgba(0,0,0,0.8); display:flex; align-items:center; justify-content:center; z-index:200; backdrop-filter:blur(6px); }
  .modal-box { background:var(--surface); border:1px solid var(--border2); border-radius:12px; padding:24px; max-width:460px; width:90%; display:flex; flex-direction:column; gap:14px; box-shadow:0 24px 64px rgba(0,0,0,0.6); }
  .modal-box.wide { max-width:580px; }
  .modal-title { display:flex; align-items:center; gap:8px; font-size:16px; font-weight:800; }
  .modal-desc  { font-size:13px; color:var(--text-dim); }
  .modal-note  { font-size:12px; padding:10px; border-radius:6px; }
  .modal-note.purple { background:rgba(168,85,247,0.1); border:1px solid #a855f744; color:#c084fc; }
  .modal-note.red    { background:rgba(255,51,102,0.08); border:1px solid #ff336644; color:#ff8899; }
  .modal-input { padding:8px 12px; border-radius:6px; border:1px solid var(--border2); background:var(--surface2); color:var(--text); font-family:var(--mono); font-size:13px; outline:none; transition:border-color 0.15s; }
  .modal-input:focus { border-color:var(--accent); }
  .modal-actions { display:flex; gap:8px; justify-content:flex-end; }
  .mbtn { padding:8px 18px; border-radius:6px; border:1px solid; cursor:pointer; font-family:var(--sans); font-size:13px; font-weight:700; transition:all 0.15s; }
  .mbtn.cancel  { border-color:var(--border2); background:var(--surface2); color:var(--text-dim); }
  .mbtn.cancel:hover { border-color:var(--text-dim); color:var(--text); }
  .mbtn.primary { border-color:var(--accent); background:rgba(0,229,255,0.1); color:var(--accent); }
  .mbtn.primary:hover { background:rgba(0,229,255,0.2); }
  .mbtn.danger  { border-color:var(--red); background:rgba(255,51,102,0.1); color:var(--red); }
  .mbtn.danger:hover  { background:rgba(255,51,102,0.2); }
  .revoke-text { font-size:11px; font-family:var(--mono); color:#ff8899; background:rgba(255,0,0,0.05); border:1px solid #ff000033; border-radius:6px; padding:14px; white-space:pre-wrap; max-height:260px; overflow-y:auto; }

  .lc-empty { padding:60px; text-align:center; color:var(--text-dim); font-size:14px; }
`;
