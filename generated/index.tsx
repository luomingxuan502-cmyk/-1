
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { 
  Zap, Flame, FlaskConical, Trash2, RotateCw, 
  Lightbulb, Power, BoxSelect, Move, Beaker, 
  Thermometer, Plus, X, AlertTriangle, PlayCircle
} from 'lucide-react';

// ==========================================
// 1. MATH & PHYSICS ENGINE (MNA SOLVER)
// ==========================================

const solveLinearSystem = (A: number[][], b: number[]): number[] | null => {
  const n = A.length;
  if (n === 0) return [];
  // Clone to avoid mutating original
  const M = A.map((row, i) => [...row, b[i]]);

  for (let i = 0; i < n; i++) {
    // Pivot
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(M[k][i]) > Math.abs(M[maxRow][i])) maxRow = k;
    }
    [M[i], M[maxRow]] = [M[maxRow], M[i]];

    // Singular or near-singular
    if (Math.abs(M[i][i]) < 1e-10) continue; 

    // Eliminate
    for (let k = i + 1; k < n; k++) {
      const factor = M[k][i] / M[i][i];
      for (let j = i; j <= n; j++) {
        M[k][j] -= factor * M[i][j];
      }
    }
  }

  // Back-substitution
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    if (Math.abs(M[i][i]) < 1e-10) continue;
    let sum = 0;
    for (let j = i + 1; j < n; j++) {
      sum += M[i][j] * x[j];
    }
    x[i] = (M[i][n] - sum) / M[i][i];
  }
  return x;
};

// ==========================================
// 2. CONSTANTS & TYPES
// ==========================================

const MODES = { PHYSICS: 'PHYSICS', CHEMISTRY: 'CHEMISTRY' };

const COMP_TYPES = {
  BATTERY: 'BATTERY', // 1.5V
  RESISTOR: 'RESISTOR', // 10 Ohm
  BULB: 'BULB', // 10 Ohm (visual brightness)
  SWITCH: 'SWITCH', // 0 Ohm (closed) or Open
};

const CHEM_TYPES = {
  BEAKER: 'BEAKER',
  TEST_TUBE: 'TEST_TUBE',
  ALCOHOL_LAMP: 'ALCOHOL_LAMP',
  IRON_STAND: 'IRON_STAND'
};

// ==========================================
// 3. UI HELPER COMPONENTS
// ==========================================

const Branding = () => (
  <div className="fixed bottom-6 right-8 pointer-events-none select-none z-50 text-right mix-blend-multiply">
    <div className="text-[10px] tracking-[0.2em] uppercase mb-1 font-medium text-neutral-500">Designed & Created by</div>
    <div className="text-xl font-bold tracking-tight text-neutral-900">罗茗轩</div>
  </div>
);

const GlassPanel = ({ children, className = "" }: { children: React.ReactNode, className?: string }) => (
  <div className={`glass-panel rounded-[1.5rem] shadow-xl shadow-black/5 ${className}`}>
    {children}
  </div>
);

const IconButton = ({ icon: Icon, label, onClick, active = false, danger = false }: any) => (
  <button 
    onClick={onClick}
    className={`
      relative flex flex-col items-center justify-center w-16 h-16 sm:w-20 sm:h-20 transition-all duration-300 ease-out
      hover:scale-105 active:scale-95 rounded-2xl group
    `}
  >
    <div className={`
      p-3.5 rounded-2xl mb-1.5 transition-all duration-300 shadow-sm
      ${active ? 'bg-blue-500 text-white shadow-blue-500/30' : (danger ? 'bg-red-50 text-red-500 hover:bg-red-100' : 'bg-white text-neutral-600 hover:bg-neutral-50 hover:shadow-md')}
    `}>
      <Icon size={22} strokeWidth={2} />
    </div>
    <span className={`text-[11px] font-medium tracking-wide ${active ? 'text-blue-600' : 'text-neutral-500'}`}>
      {label}
    </span>
  </button>
);

// ==========================================
// 4. PHYSICS MODULE
// ==========================================

const PhysicsLab = () => {
  const [components, setComponents] = useState<any[]>([]);
  const [wires, setWires] = useState<any[]>([]);
  const [tempWire, setTempWire] = useState<any>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [simResults, setSimResults] = useState<{ voltages: any, currents: any, find: any }>({ voltages: {}, currents: {}, find: null });
  const canvasRef = useRef<HTMLDivElement>(null);

  // --- MNA SOLVER ---
  useEffect(() => {
    // 1. Union-Find to identify Nodes
    const parent: Record<string, string> = {};
    const find = (i: string): string => {
      if (parent[i] === undefined) parent[i] = i;
      if (parent[i] !== i) parent[i] = find(parent[i]);
      return parent[i];
    };
    const union = (i: string, j: string) => {
      const rootI = find(i);
      const rootJ = find(j);
      if (rootI !== rootJ) parent[rootI] = rootJ;
    };

    // Wires merge ports
    wires.forEach(w => union(`${w.from}_${w.fromPort}`, `${w.to}_${w.toPort}`));
    
    // Closed Switches merge ports
    components.forEach(c => {
      if (c.type === COMP_TYPES.SWITCH && !c.properties.isOpen) {
        union(`${c.id}_0`, `${c.id}_1`);
      }
    });

    // Map unique roots to matrix indices
    const allPorts = components.flatMap(c => [`${c.id}_0`, `${c.id}_1`]);
    const uniqueRoots = Array.from(new Set(allPorts.map(find)));
    const nodeMap: Record<string, number> = {};
    uniqueRoots.forEach((r, i) => nodeMap[r] = i);
    
    const N = uniqueRoots.length;
    if (N === 0) {
      setSimResults({ voltages: {}, currents: {}, find });
      return;
    }

    // Identify Ground: Negative terminal of first battery, or just index 0
    let gndIndex = 0;
    const batteries = components.filter(c => c.type === COMP_TYPES.BATTERY);
    if (batteries.length > 0) {
      gndIndex = nodeMap[find(`${batteries[0].id}_0`)];
    }

    const K = batteries.length; // Voltage sources
    const dim = N + K;
    const G = Array(dim).fill(0).map(() => Array(dim).fill(0));
    const I_vec = Array(dim).fill(0);

    // Helpers
    const addG = (n1: string, n2: string, g: number) => {
      const u = nodeMap[find(n1)];
      const v = nodeMap[find(n2)];
      if (u === undefined || v === undefined) return;
      if (u === v) return; // Same node (shorted), no effect on matrix G usually, but we skip to avoid self-loop logic
      G[u][u] += g;
      G[v][v] += g;
      G[u][v] -= g;
      G[v][u] -= g;
    };

    // Fill Matrix
    components.forEach(c => {
      if (c.type === COMP_TYPES.RESISTOR || c.type === COMP_TYPES.BULB) {
        const r = c.properties.resistance || 10;
        addG(`${c.id}_0`, `${c.id}_1`, 1/r);
      }
    });

    batteries.forEach((bat, idx) => {
      const u = nodeMap[find(`${bat.id}_1`)]; // Positive
      const v = nodeMap[find(`${bat.id}_0`)]; // Negative
      const currentVarIdx = N + idx;
      
      // V_u - V_v = Voltage
      G[currentVarIdx][u] = 1;
      G[currentVarIdx][v] = -1;
      G[u][currentVarIdx] = 1;
      G[v][currentVarIdx] = -1;
      
      I_vec[currentVarIdx] = bat.properties.voltage || 1.5;
    });

    // Ground Constraint: V_gnd = 0
    // Replace the equation for the ground node with 1 * V_gnd = 0
    // Actually, strictly MNA adds a row. Here we just overwrite the row for gndIndex.
    for(let i=0; i<dim; i++) G[gndIndex][i] = 0;
    G[gndIndex][gndIndex] = 1;
    I_vec[gndIndex] = 0;

    const X = solveLinearSystem(G, I_vec);

    if (X) {
      const voltages: Record<string, number> = {};
      uniqueRoots.forEach((r, i) => voltages[r] = X[i]);

      const currents: Record<string, number> = {};
      
      components.forEach(c => {
        const n0 = find(`${c.id}_0`);
        const n1 = find(`${c.id}_1`);
        const v0 = voltages[n0] || 0;
        const v1 = voltages[n1] || 0;

        if (c.type === COMP_TYPES.RESISTOR || c.type === COMP_TYPES.BULB) {
          // Current flows 1 -> 0 if V1 > V0. 
          // We store magnitude mostly, but sign matters for direction.
          // Let's define positive current as flowing 1->0
          currents[c.id] = (v1 - v0) / (c.properties.resistance || 10);
        } else if (c.type === COMP_TYPES.BATTERY) {
          const idx = batteries.findIndex(b => b.id === c.id);
          // The variable X[N+idx] is the current LEAVING the positive terminal (1)
          currents[c.id] = X[N + idx]; 
        } else {
          // Switch current is tricky without extra vars, assume 0 for display or calculate from neighbors
          currents[c.id] = 0;
        }
      });
      setSimResults({ voltages, currents, find });
    } else {
      setSimResults({ voltages: {}, currents: {}, find });
    }

  }, [components, wires]);

  // --- INTERACTIONS ---
  const handleMouseDown = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setDraggedId(id);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (draggedId) {
      setComponents(prev => prev.map(c => c.id === draggedId ? { ...c, x, y } : c));
    }
    if (tempWire) {
      setTempWire((prev: any) => ({ ...prev, toX: x, toY: y }));
    }
  };

  const addComponent = (type: string) => {
    const newComp = {
      id: Date.now().toString(),
      type,
      x: 150 + Math.random() * 100,
      y: 150 + Math.random() * 100,
      rotation: 0,
      properties: {} as any
    };
    if (type === COMP_TYPES.BATTERY) newComp.properties = { voltage: 1.5 };
    if (type === COMP_TYPES.RESISTOR) newComp.properties = { resistance: 10 };
    if (type === COMP_TYPES.BULB) newComp.properties = { resistance: 10 };
    if (type === COMP_TYPES.SWITCH) newComp.properties = { isOpen: true };
    setComponents(p => [...p, newComp]);
  };

  const getPortPos = (c: any, portIdx: number) => {
    // 0: Left, 1: Right (before rotation)
    // Local coords relative to center: (-30, 0) and (30, 0)
    const offset = portIdx === 0 ? -30 : 30;
    const rad = (c.rotation * Math.PI) / 180;
    return {
      x: c.x + offset * Math.cos(rad),
      y: c.y + offset * Math.sin(rad)
    };
  };

  return (
    <div className="relative w-full h-full bg-[#f5f5f7] overflow-hidden flex flex-col items-center select-none">
      <div 
        ref={canvasRef}
        className="absolute inset-0 cursor-crosshair"
        onMouseMove={handleMouseMove}
        onMouseUp={() => { setDraggedId(null); setTempWire(null); }}
        style={{ backgroundImage: 'radial-gradient(#d4d4d8 1.5px, transparent 1.5px)', backgroundSize: '24px 24px' }}
      >
        <svg className="absolute inset-0 w-full h-full pointer-events-none overflow-visible">
          {wires.map(w => {
            const c1 = components.find(c => c.id === w.from);
            const c2 = components.find(c => c.id === w.to);
            if (!c1 || !c2) return null;
            const p1 = getPortPos(c1, w.fromPort);
            const p2 = getPortPos(c2, w.toPort);

            // Determine visual current in this wire
            // Heuristic: Use current of the source component
            // If connected to Port 1 (Positive/Right), flows OUT if I>0
            const i1 = simResults.currents[w.from] || 0;
            // If connected to port 1, component current contributes +i1 to wire. If port 0, -i1.
            // This is a simplification. Real MNA gives branch currents. 
            // Better visual: Use node potentials. Flow from High V to Low V.
            let v1 = 0, v2 = 0;
            if (simResults.find) {
              v1 = simResults.voltages[simResults.find(`${w.from}_${w.fromPort}`)] || 0;
              v2 = simResults.voltages[simResults.find(`${w.to}_${w.toPort}`)] || 0;
            }
            // For wires, potential is same. We need the branch current calculated in MNA or component current.
            // Fallback: Component Current.
            // Let's animate based on connected component current magnitude for "liveliness".
            const currentMag = Math.abs(i1); 
            // Speed cap
            const speed = Math.min(currentMag * 5, 10);
            const isFlowing = speed > 0.1;

            return (
              <g key={w.id} onClick={() => setWires(ws => ws.filter(x => x.id !== w.id))} className="cursor-pointer group pointer-events-auto">
                <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="transparent" strokeWidth="20" />
                <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#64748b" strokeWidth="4" strokeLinecap="round" className="group-hover:stroke-red-400 transition-colors" />
                {isFlowing && (
                  <line 
                    x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} 
                    stroke="#fbbf24" strokeWidth="2" strokeDasharray="6,6" 
                    className="animate-flow pointer-events-none mix-blend-plus-lighter"
                    style={{ animationDuration: `${3/speed}s` }}
                  />
                )}
              </g>
            );
          })}
          {tempWire && (
            <line x1={tempWire.x} y1={tempWire.y} x2={tempWire.toX} y2={tempWire.toY} stroke="#94a3b8" strokeWidth="2" strokeDasharray="5,5" />
          )}
        </svg>

        {components.map(c => {
          const current = simResults.currents[c.id] || 0;
          const n0 = simResults.find ? simResults.find(`${c.id}_0`) : '';
          const n1 = simResults.find ? simResults.find(`${c.id}_1`) : '';
          const v0 = simResults.voltages[n0] || 0;
          const v1 = simResults.voltages[n1] || 0;
          const voltageDrop = Math.abs(v1 - v0);

          return (
            <div 
              key={c.id}
              className="absolute group"
              style={{ 
                left: c.x, top: c.y, width: 80, height: 50,
                transform: `translate(-50%, -50%) rotate(${c.rotation}deg)` 
              }}
              onMouseDown={(e) => handleMouseDown(e, c.id)}
              onDoubleClick={() => setComponents(cs => cs.map(x => x.id===c.id ? {...x, rotation: (x.rotation+90)%360} : x))}
            >
              {/* Connection Ports */}
              {[0, 1].map(portIdx => (
                <div 
                  key={portIdx}
                  className={`
                    absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full border border-white/50 z-20 cursor-crosshair
                    hover:scale-150 transition-transform shadow-sm
                    ${portIdx === 0 ? 'left-[-4px] bg-blue-500' : 'right-[-4px] bg-red-500'}
                  `}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    const p = getPortPos(c, portIdx);
                    setTempWire({ from: c.id, fromPort: portIdx, x: p.x, y: p.y, toX: p.x, toY: p.y });
                  }}
                  onMouseUp={(e) => {
                    e.stopPropagation();
                    if(tempWire && tempWire.from !== c.id) {
                      setWires(ws => [...ws, { id: Date.now().toString(), from: tempWire.from, fromPort: tempWire.fromPort, to: c.id, toPort: portIdx }]);
                      setTempWire(null);
                    }
                  }}
                />
              ))}

              <div className="w-full h-full relative flex items-center justify-center pointer-events-none">
                 {/* Delete Button */}
                 <button 
                  className="absolute -top-6 -right-2 bg-white text-red-500 rounded-full p-1 opacity-0 group-hover:opacity-100 shadow-md hover:scale-110 transition-all pointer-events-auto"
                  onClick={(e) => {
                    e.stopPropagation();
                    setComponents(cs => cs.filter(x => x.id !== c.id));
                    setWires(ws => ws.filter(w => w.from !== c.id && w.to !== c.id));
                  }}
                >
                  <Trash2 size={12} />
                </button>

                {c.type === COMP_TYPES.BATTERY && (
                  <div className="w-14 h-8 bg-gradient-to-r from-neutral-800 to-neutral-600 rounded shadow-lg border border-neutral-500 flex items-center justify-center relative">
                    <span className="text-[10px] font-bold text-white tracking-widest">1.5V</span>
                    <div className="absolute left-1 text-[8px] text-white/40">-</div>
                    <div className="absolute right-1 text-[8px] text-white/40">+</div>
                  </div>
                )}
                {c.type === COMP_TYPES.RESISTOR && (
                   <div className="w-16 h-4 bg-[#eab308] rounded-full border border-yellow-600 shadow-sm flex items-center justify-evenly px-1 overflow-hidden">
                      <div className="w-1 h-full bg-red-600 opacity-80"></div>
                      <div className="w-1 h-full bg-blue-600 opacity-80"></div>
                      <div className="w-1 h-full bg-black opacity-80"></div>
                   </div>
                )}
                {c.type === COMP_TYPES.BULB && (
                  <div className="relative w-12 h-12 flex items-center justify-center">
                    <div 
                       className="absolute inset-0 bg-yellow-300 rounded-full blur-xl transition-opacity duration-300"
                       style={{ opacity: Math.min(Math.abs(current) * 3, 1) }}
                    />
                    <div className="relative z-10 bg-white border border-neutral-200 rounded-full p-2 shadow-sm">
                      <Lightbulb 
                        size={20} 
                        className={`transition-colors duration-300 ${Math.abs(current) > 0.05 ? 'text-yellow-500 fill-yellow-500' : 'text-neutral-300'}`} 
                      />
                    </div>
                  </div>
                )}
                {c.type === COMP_TYPES.SWITCH && (
                  <div 
                    className="w-14 h-8 flex items-center justify-center pointer-events-auto cursor-pointer"
                    onClick={() => setComponents(cs => cs.map(x => x.id===c.id ? {...x, properties: {...x.properties, isOpen: !x.properties.isOpen}} : x))}
                  >
                     <div className="relative w-full h-2 bg-neutral-300 rounded">
                        <div className={`
                          absolute left-0 w-full h-1 bg-neutral-800 origin-left transition-transform duration-300
                          ${c.properties.isOpen ? '-rotate-[30deg]' : 'rotate-0'}
                        `} />
                        <div className="absolute left-0 w-2 h-2 bg-neutral-600 rounded-full -top-[2px]" />
                        <div className="absolute right-0 w-2 h-2 bg-neutral-600 rounded-full -top-[2px]" />
                     </div>
                  </div>
                )}

                {/* Data Tooltip */}
                <div className="absolute -bottom-10 bg-black/80 backdrop-blur text-white text-[10px] px-2 py-1 rounded-md opacity-0 group-hover:opacity-100 transition-opacity z-50 whitespace-nowrap pointer-events-none">
                  <div className="font-mono">
                    {voltageDrop.toFixed(2)}V · {Math.abs(current).toFixed(2)}A
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="absolute bottom-8 z-40">
        <GlassPanel className="flex p-2 gap-3 items-center">
          <IconButton icon={BoxSelect} label="电池" onClick={() => addComponent(COMP_TYPES.BATTERY)} />
          <IconButton icon={RotateCw} label="电阻" onClick={() => addComponent(COMP_TYPES.RESISTOR)} />
          <IconButton icon={Lightbulb} label="灯泡" onClick={() => addComponent(COMP_TYPES.BULB)} />
          <IconButton icon={Power} label="开关" onClick={() => addComponent(COMP_TYPES.SWITCH)} />
          <div className="w-px h-12 bg-neutral-300 mx-1" />
          <IconButton icon={Trash2} label="清空" danger onClick={() => { setComponents([]); setWires([]); setSimResults({voltages:{}, currents:{}, find:null}); }} />
        </GlassPanel>
      </div>
    </div>
  );
};

// ==========================================
// 5. CHEMISTRY MODULE
// ==========================================

const ChemistryLab = () => {
  const [items, setItems] = useState<any[]>([
    { id: 'lamp', type: CHEM_TYPES.ALCOHOL_LAMP, x: 200, y: 500, isOn: false },
    { id: 'stand', type: CHEM_TYPES.IRON_STAND, x: 200, y: 320 },
    { id: 'tube1', type: CHEM_TYPES.TEST_TUBE, x: 350, y: 350, temp: 25, liquid: 40, color: '#60a5fa' },
    { id: 'beaker1', type: CHEM_TYPES.BEAKER, x: 450, y: 500, temp: 25, liquid: 70, color: '#34d399' },
  ]);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  // Thermodynamics Loop
  useEffect(() => {
    const timer = setInterval(() => {
      setItems(prev => {
        const next = JSON.parse(JSON.stringify(prev));
        const lamp = next.find((i: any) => i.type === CHEM_TYPES.ALCOHOL_LAMP);
        
        next.forEach((item: any) => {
          if (item.type === CHEM_TYPES.TEST_TUBE || item.type === CHEM_TYPES.BEAKER) {
            let isHeating = false;
            // Check intersection with flame
            if (lamp && lamp.isOn) {
               // Hitbox: X within 40px, Y: Item bottom is 50-250px above Lamp Y
               const dx = Math.abs(item.x - lamp.x);
               const dy = lamp.y - item.y; 
               if (dx < 50 && dy > 40 && dy < 280) isHeating = true;
            }

            if (isHeating) {
              item.temp = Math.min(item.temp + 0.8, 100);
              // Evaporation logic could go here
            } else {
              item.temp = Math.max(item.temp - 0.2, 25);
            }
          }
        });
        return next;
      });
    }, 50);
    return () => clearInterval(timer);
  }, []);

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!draggedId) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    setItems(prev => prev.map(i => i.id === draggedId ? { ...i, x: e.clientX - rect.left, y: e.clientY - rect.top } : i));
  };

  const addItem = (type: string) => {
    setItems(prev => [...prev, {
      id: Date.now().toString(),
      type,
      x: 300 + Math.random() * 100,
      y: 300 + Math.random() * 100,
      temp: 25,
      liquid: 50,
      color: type === CHEM_TYPES.BEAKER ? '#34d399' : '#60a5fa',
      isOn: false
    }]);
  };

  return (
    <div className="relative w-full h-full bg-[#f5f5f7] overflow-hidden flex flex-col items-center select-none">
      <div 
        ref={canvasRef}
        className="absolute inset-0"
        onMouseMove={handleMouseMove}
        onMouseUp={() => setDraggedId(null)}
        style={{ backgroundImage: 'radial-gradient(#d4d4d8 1.5px, transparent 1.5px)', backgroundSize: '24px 24px' }}
      >
        {items.map(item => (
          <div
            key={item.id}
            className="absolute cursor-grab active:cursor-grabbing transition-transform"
            style={{ 
              left: item.x, top: item.y, 
              transform: 'translate(-50%, -50%)', 
              zIndex: draggedId === item.id ? 100 : 10 
            }}
            onMouseDown={(e) => { e.stopPropagation(); setDraggedId(item.id); }}
          >
             {/* Delete */}
             <button 
                className="absolute -top-6 -right-6 bg-white/90 p-1.5 rounded-full shadow-sm text-red-500 opacity-0 hover:opacity-100 transition-opacity z-50 hover:scale-110"
                onMouseDown={(e) => { e.stopPropagation(); setItems(ps => ps.filter(p => p.id !== item.id)); }}
             >
                <Trash2 size={14} />
             </button>

             {/* RENDERERS */}
             {item.type === CHEM_TYPES.ALCOHOL_LAMP && (
               <div className="flex flex-col items-center w-24 relative group" onClick={() => setItems(ps => ps.map(p => p.id===item.id ? {...p, isOn:!p.isOn} : p))}>
                  {item.isOn && (
                    <div className="absolute -top-14 left-1/2 -translate-x-1/2 w-8 h-16 pointer-events-none">
                      <div className="flame-anim w-full h-full bg-orange-400 rounded-full blur-md opacity-80 mix-blend-screen" />
                      <div className="absolute bottom-1 left-2 w-4 h-6 bg-blue-500 rounded-full blur-md opacity-70" />
                    </div>
                  )}
                  <div className="w-3 h-5 bg-neutral-300 rounded-t" />
                  <div className="w-20 h-14 bg-white/30 backdrop-blur-sm border-2 border-neutral-300 rounded-xl relative overflow-hidden shadow-lg">
                    <div className="absolute bottom-0 w-full h-3/4 bg-blue-500/20 border-t border-blue-400/30" />
                  </div>
                  <div className="mt-2 text-[10px] text-neutral-400 font-medium group-hover:text-blue-500 transition-colors">点击开关</div>
               </div>
             )}

             {item.type === CHEM_TYPES.IRON_STAND && (
                <div className="w-40 h-80 pointer-events-none opacity-80 relative">
                   <div className="absolute bottom-0 left-8 w-24 h-3 bg-neutral-600 rounded-full shadow" />
                   <div className="absolute bottom-3 left-20 w-2 h-72 bg-neutral-500 rounded-t-full" />
                   <div className="absolute top-20 left-20 w-16 h-2 bg-neutral-500" />
                   <div className="absolute top-18 right-4 w-1 h-6 bg-neutral-400" /> {/* Clamp */}
                </div>
             )}

             {item.type === CHEM_TYPES.TEST_TUBE && (
                <div className="w-10 h-36 rounded-b-full border-[3px] border-neutral-300/80 bg-white/10 backdrop-blur-[1px] relative overflow-hidden shadow-lg group">
                   <div className="absolute bottom-0 w-full transition-all duration-300" style={{ height: `${item.liquid}%`, backgroundColor: item.color, opacity: 0.6 }}>
                      {item.temp >= 98 && (
                        <div className="absolute inset-0">
                          {[1,2,3].map(i => (
                            <div key={i} className="bubble" style={{ width: 4+i, height: 4+i, left: `${20+i*20}%`, animation: `bubble-rise ${0.6+i*0.1}s infinite linear` }} />
                          ))}
                        </div>
                      )}
                   </div>
                   <div className="absolute top-0 right-0 p-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <div className="bg-black/70 text-white text-[9px] px-1.5 rounded">{item.temp.toFixed(0)}°C</div>
                   </div>
                </div>
             )}

             {item.type === CHEM_TYPES.BEAKER && (
               <div className="w-24 h-32 border-x-[3px] border-b-[4px] border-neutral-300/80 rounded-b-xl bg-white/10 backdrop-blur-[1px] relative overflow-hidden shadow-xl group">
                  <div className="absolute bottom-0 w-full transition-all duration-300" style={{ height: `${item.liquid}%`, backgroundColor: item.color, opacity: 0.5 }}>
                      {item.temp >= 98 && (
                        <div className="absolute inset-0">
                          {[1,2,3,4,5].map(i => (
                            <div key={i} className="bubble" style={{ width: 6+i, height: 6+i, left: `${10+i*15}%`, animation: `bubble-rise ${0.8+Math.random()}s infinite linear` }} />
                          ))}
                        </div>
                      )}
                  </div>
                   {/* Measurement Lines */}
                   <div className="absolute left-2 top-6 flex flex-col gap-4 opacity-40 pointer-events-none">
                      <div className="w-3 h-px bg-neutral-800" />
                      <div className="w-5 h-px bg-neutral-800" />
                      <div className="w-3 h-px bg-neutral-800" />
                   </div>
                   <div className="absolute top-0 right-0 p-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <div className="bg-black/70 text-white text-[9px] px-1.5 rounded">{item.temp.toFixed(0)}°C</div>
                   </div>
               </div>
             )}
          </div>
        ))}
      </div>

      <div className="absolute bottom-8 z-40">
        <GlassPanel className="flex p-2 gap-3 items-center">
          <IconButton icon={Flame} label="酒精灯" onClick={() => addItem(CHEM_TYPES.ALCOHOL_LAMP)} />
          <IconButton icon={Move} label="铁架台" onClick={() => addItem(CHEM_TYPES.IRON_STAND)} />
          <IconButton icon={Thermometer} label="试管" onClick={() => addItem(CHEM_TYPES.TEST_TUBE)} />
          <IconButton icon={Beaker} label="烧杯" onClick={() => addItem(CHEM_TYPES.BEAKER)} />
          <div className="w-px h-12 bg-neutral-300 mx-1" />
          <IconButton icon={Trash2} label="清空" danger onClick={() => setItems([])} />
        </GlassPanel>
      </div>
    </div>
  );
};

// ==========================================
// 6. ROOT APP
// ==========================================

const App = () => {
  const [mode, setMode] = useState(MODES.PHYSICS);

  return (
    <div className="w-screen h-screen overflow-hidden text-neutral-800 font-sans selection:bg-blue-100">
      {/* Mode Switcher */}
      <div className="fixed top-8 left-1/2 -translate-x-1/2 z-50">
        <div className="bg-white/80 backdrop-blur-md p-1.5 rounded-full shadow-xl border border-white/50 flex gap-1">
          <button
            onClick={() => setMode(MODES.PHYSICS)}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 ${
              mode === MODES.PHYSICS ? 'bg-neutral-900 text-white shadow-lg' : 'text-neutral-500 hover:text-neutral-900 hover:bg-white/50'
            }`}
          >
            <Zap size={16} /> 物理区
          </button>
          <button
            onClick={() => setMode(MODES.CHEMISTRY)}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 ${
              mode === MODES.CHEMISTRY ? 'bg-neutral-900 text-white shadow-lg' : 'text-neutral-500 hover:text-neutral-900 hover:bg-white/50'
            }`}
          >
            <FlaskConical size={16} /> 化学区
          </button>
        </div>
      </div>
      
      {mode === MODES.PHYSICS ? <PhysicsLab /> : <ChemistryLab />}
      
      <Branding />
    </div>
  );
};

const root = createRoot(document.getElementById('root')!);
root.render(<App />);
