import React, { useCallback, useEffect, useRef, useState } from 'react';

export type KbTech = 'pizz' | 'arco' | 'slap';
export interface KbNote { midi: number; vel: number; tech: KbTech; dur: number }

const STRINGS = [
  { name: 'G', midi: 43 }, { name: 'D', midi: 38 }, { name: 'A', midi: 33 }, { name: 'E', midi: 28 },
];
const POSITIONS = 13; // leer + 12 Halbtöne
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const kbName = (m: number) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
const KEYS = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'z', 'h', 'u', 'j', 'k']; // ab E, QWERTZ
const WALK = [ // 12 Takte Blues in F
  29, 33, 36, 39, 34, 38, 41, 38, 29, 33, 36, 39, 29, 31, 33, 35,
  34, 38, 41, 44, 34, 36, 38, 40, 29, 33, 36, 33, 29, 31, 33, 29,
  36, 40, 43, 40, 34, 38, 41, 39, 29, 33, 38, 37, 36, 31, 34, 35,
];

/** Spielt einen Ton. Ohne dur bei "arco" klingt er, bis die zurückgegebene Funktion aufgerufen wird. */
export function playKontrabass(ctx: BaseAudioContext, dest: AudioNode, midi: number, vel: number,
  t: number, tech: KbTech, dur?: number): () => void {
  const f = 440 * Math.pow(2, (midi - 69) / 12);
  const arco = tech === 'arco';
  const amp = ctx.createGain();
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = arco ? 2 : 0.8;
  const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 110; body.gain.value = 7; body.Q.value = 1.2;
  const wood = ctx.createBiquadFilter(); wood.type = 'peaking'; wood.frequency.value = 240; wood.gain.value = 4; wood.Q.value = 2;
  lp.connect(body); body.connect(wood); wood.connect(amp); amp.connect(dest);

  const oscs: OscillatorNode[] = [];
  const osc = (type: OscillatorType, freq: number, level: number) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = type; o.frequency.value = freq; g.gain.value = level;
    o.connect(g); g.connect(lp); o.start(t); oscs.push(o);
  };
  osc('sawtooth', f, arco ? 0.55 : 0.35);
  osc('triangle', f, 0.6);
  osc('sine', f, 0.7);
  osc('sine', f * 2, 0.25); // macht tiefe Töne auch auf kleinen Lautsprechern hörbar

  const peak = 0.42 * vel;
  const length = dur ?? (arco ? undefined : tech === 'slap' ? 1.1 : 1.8);
  if (arco) {
    lp.frequency.value = Math.min(1600, 350 + f * 6);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(peak * 0.75, t + 0.14);
    const lfo = ctx.createOscillator(); const depth = ctx.createGain();
    lfo.frequency.value = 5; depth.gain.setValueAtTime(0, t); depth.gain.linearRampToValueAtTime(f * 0.008, t + 0.7);
    lfo.connect(depth); oscs.slice(0, 3).forEach((o) => depth.connect(o.frequency)); lfo.start(t); oscs.push(lfo);
  } else {
    lp.frequency.setValueAtTime(tech === 'slap' ? 3200 : 1400, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + 0.5);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + (length as number));
    // Anschlaggeräusch (Finger bzw. Saite auf dem Griffbrett)
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.04), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const n = ctx.createBufferSource(); n.buffer = buf;
    const nf = ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = tech === 'slap' ? 2200 : 700;
    const ng = ctx.createGain(); ng.gain.value = (tech === 'slap' ? 0.5 : 0.16) * vel;
    n.connect(nf); nf.connect(ng); ng.connect(dest); n.start(t);
  }

  const release = (at: number) => {
    amp.gain.setTargetAtTime(0.0001, at, 0.08);
    oscs.forEach((o) => { try { o.stop(at + 0.6); } catch { /* schon gestoppt */ } });
  };
  if (length !== undefined) {
    if (arco) release(t + length);
    else oscs.forEach((o) => o.stop(t + length + 0.05));
    return () => {};
  }
  return () => release(ctx.currentTime);
}

const FIGURE_CSS = `
@keyframes kb-string { 0%,100% { transform: translateX(-3px) } 50% { transform: translateX(3px) } }
@keyframes kb-pluck { 0% { transform: translate(0,0) } 35% { transform: translate(22px,4px) } 100% { transform: translate(0,0) } }
@keyframes kb-slap { 0% { transform: translate(14px,-26px) } 30% { transform: translate(0,4px) } 100% { transform: translate(14px,-26px) } }
@keyframes kb-bow { 0%,100% { transform: translateX(-34px) } 50% { transform: translateX(34px) } }
@keyframes kb-body { 30% { transform: scale(1.018) } }
@media (prefers-reduced-motion: reduce) { .kb-fig * { animation: none !important } }
`;

/** Gezeichneter Kontrabass: Saite schwingt, Greifhand wandert, Finger bzw. Bogen spielen. */
function BassFigure({ anim, onPlay, onRelease }: {
  anim: { s: number; pos: number; tech: KbTech; n: number; on: boolean } | null;
  onPlay: (id: string, s: number, pos: number) => void;
  onRelease: (id: string) => void;
}) {
  const grip = useRef([0, 0, 0, 0]); // gegriffene Lage je Saite
  const touching = useRef(new Map<number, string>());
  const cursor = useRef({ s: 3, pos: 0 }); // für die Pfeiltasten

  // Zeigerposition -> Saite und Lage. Unten am Steg wird die zuletzt gegriffene Lage gezupft.
  const hitTest = (e: React.PointerEvent<SVGSVGElement>) => {
    const m = e.currentTarget.getScreenCTM();
    if (!m) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    if (pt.x < 66 || pt.x > 134 || pt.y < 44 || pt.y > 310) return null;
    const s = Math.min(3, Math.max(0, Math.round((121 - pt.x) / 14)));
    const neck = pt.y < 240;
    const pos = neck ? Math.min(12, Math.max(0, Math.round((pt.y - 56) / 14))) : grip.current[s];
    return { s, pos, key: `${neck ? 'n' : 'b'}-${s}-${pos}` };
  };
  const touch = (e: React.PointerEvent<SVGSVGElement>) => {
    const h = hitTest(e);
    if (!h || touching.current.get(e.pointerId) === h.key) return;
    touching.current.set(e.pointerId, h.key);
    grip.current[h.s] = h.pos; cursor.current = { s: h.s, pos: h.pos };
    onPlay(`f${e.pointerId}`, h.s, h.pos);
  };
  const end = (e: React.PointerEvent) => {
    if (touching.current.delete(e.pointerId)) onRelease(`f${e.pointerId}`);
  };
  const keyDown = (e: React.KeyboardEvent) => {
    const c = cursor.current;
    const step: Record<string, [number, number]> = {
      ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], ' ': [0, 0], Enter: [0, 0],
    };
    const d = step[e.key];
    if (!d) return;
    e.preventDefault();
    if (e.repeat) return;
    c.s = Math.min(3, Math.max(0, c.s + d[0])); c.pos = Math.min(12, Math.max(0, c.pos + d[1]));
    grip.current[c.s] = c.pos;
    onPlay('fkey', c.s, c.pos);
  };
  const on = !!anim?.on;
  const x = (s: number) => 121 - s * 14; // s=0 ist die G-Saite (rechts), E links
  const stopY = 56 + (anim?.pos ?? 0) * 14;
  const arco = anim?.tech === 'arco';
  const move = !on ? undefined : arco ? 'kb-bow 1.1s ease-in-out infinite'
    : anim!.tech === 'slap' ? 'kb-slap .4s ease-in' : 'kb-pluck .45s ease-out';
  return (
    <svg viewBox="0 0 200 360" className="kb-fig mx-auto mb-3 block h-[30rem] max-w-full touch-none select-none cursor-pointer"
      role="application" tabIndex={0} aria-label="Spielbarer Kontrabass: Pfeiltasten wählen Saite und Lage, Leertaste spielt"
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); touch(e); }}
      onPointerMove={(e) => { if (touching.current.has(e.pointerId)) touch(e); }}
      onPointerUp={end} onPointerCancel={end}
      onKeyDown={keyDown} onKeyUp={() => onRelease('fkey')} onBlur={() => onRelease('fkey')}>
      <style>{FIGURE_CSS}</style>
      <g key={`b${anim?.n}`} style={{ transformOrigin: '100px 250px', animation: on && !arco ? 'kb-body .35s ease-out' : undefined }}>
        <path d="M100 130C70 130 52 142 52 168C52 190 70 196 70 214C70 232 38 240 38 278C38 318 66 336 100 336C134 336 162 318 162 278C162 240 130 232 130 214C130 196 148 190 148 168C148 142 130 130 100 130Z"
          fill="#9a4f1c" stroke="#4a2208" strokeWidth="4" />
        <path d="M68 222q-10 18 0 40M132 222q10 18 0 40" fill="none" stroke="#2a1204" strokeWidth="4" strokeLinecap="round" />
      </g>
      <path d="M100 336v20" stroke="#999" strokeWidth="4" />
      <rect x="68" y="44" width="64" height="196" rx="5" fill="#1c100a" />
      {[5, 7, 12].map((p) => <circle key={p} cx="100" cy={56 + p * 14} r="3" fill="#e8d8b0" opacity=".6" />)}
      <path d="M92 46V22a11 11 0 1 1 16 9V46" fill="#7a3d14" stroke="#4a2208" strokeWidth="2" />
      <path d="M92 28H78M108 40h14M92 40H78" stroke="#c9b27c" strokeWidth="4" strokeLinecap="round" />
      <rect x="70" y="286" width="60" height="6" fill="#e8d8b0" />
      <path d="M72 298h56l-18 32H90z" fill="#1c100a" />
      {STRINGS.map((s, i) => {
        const hit = on && anim!.s === i;
        return (
          <line key={s.name} x1={x(i)} x2={x(i)} y1="46" y2="298" stroke={hit ? '#ffb020' : '#d8c9a0'}
            strokeWidth={1 + i * 0.5} style={{ animation: hit ? 'kb-string .07s linear infinite' : undefined }} />
        );
      })}
      {/* Greifhand: wandert mit der Lage am Griffbrett */}
      <g style={{ transform: `translateY(${stopY}px)`, transition: 'transform .12s ease-out', opacity: anim && anim.pos > 0 ? 1 : 0.45 }}>
        <ellipse cx="58" cy="0" rx="13" ry="10" fill="#e0ac85" />
        <path d={`M64 0H${x(anim?.s ?? 3)}`} stroke="#e0ac85" strokeWidth="7" strokeLinecap="round" />
      </g>
      {/* Spielhand: zupft, slappt oder führt den Bogen */}
      <g key={`h${anim?.n}`} style={{ animation: move }}>
        {arco ? (
          <>
            <path d="M46 262H160" stroke="#d9b98a" strokeWidth="4" strokeLinecap="round" />
            <path d="M52 267H156" stroke="#f4efe0" strokeWidth="2" />
            <ellipse cx="164" cy="265" rx="14" ry="10" fill="#e0ac85" />
          </>
        ) : (
          <>
            <ellipse cx="156" cy="256" rx="15" ry="11" fill="#e0ac85" />
            <path d={`M148 256L${x(anim?.s ?? 1) + 3} 262`} stroke="#e0ac85" strokeWidth="8" strokeLinecap="round" />
          </>
        )}
      </g>
    </svg>
  );
}

export function KontrabassMode(props: {
  active: boolean;
  ensureCtx: () => AudioContext;
  getDest: () => AudioNode;
  bpm: number;
  clearNonce: number;
  playback?: { midi: number; tech: KbTech; dur: number; n: number } | null;
  onRecord: (n: KbNote) => void;
}) {
  const [tech, setTech] = useState<KbTech>('pizz');
  const [lit, setLit] = useState<string | null>(null);
  const [notes, setNotes] = useState<number[]>([]);
  const [walking, setWalking] = useState(false);
  // Animation: welche Saite schwingt, wie und wie lange
  const [anim, setAnim] = useState<{ s: number; pos: number; tech: KbTech; n: number; on: boolean } | null>(null);
  const animTimer = useRef(0);
  const animate = useCallback((midi: number, t: KbTech, ms?: number, str?: number) => {
    let s = str ?? STRINGS.findIndex((x) => midi >= x.midi);
    if (s < 0) s = STRINGS.length - 1;
    window.clearTimeout(animTimer.current);
    setAnim((a) => ({ s, pos: Math.max(0, midi - STRINGS[s].midi), tech: t, n: (a?.n ?? 0) + 1, on: true }));
    if (ms) animTimer.current = window.setTimeout(() => setAnim((a) => a && { ...a, on: false }), ms);
  }, []);
  const calm = useCallback(() => setAnim((a) => a && { ...a, on: false }), []);
  const held = useRef(new Map<string, () => void>());
  const p = useRef(props); p.current = props;

  const stopAll = useCallback(() => { held.current.forEach((s) => s()); held.current.clear(); setLit(null); calm(); }, [calm]);

  const press = useCallback((id: string, midi: number, cell: string) => {
    const ctx = p.current.ensureCtx();
    held.current.get(id)?.();
    held.current.set(id, playKontrabass(ctx, p.current.getDest(), midi, 0.9, ctx.currentTime, tech));
    animate(midi, tech, tech === 'arco' ? undefined : tech === 'slap' ? 500 : 900, Number(cell.split('-')[0]));
    setLit(cell); setNotes((n) => [...n.slice(-15), midi]);
    p.current.onRecord({ midi, vel: 0.9, tech, dur: tech === 'arco' ? 0.8 : 0.5 });
  }, [tech, animate]);
  const lift = useCallback((id: string) => {
    held.current.get(id)?.(); held.current.delete(id); setLit(null);
    if (tech === 'arco' && held.current.size === 0) calm();
  }, [tech, calm]);

  // Zelle zu einer Tonhöhe: möglichst tiefe Lage
  const cellFor = (midi: number) => {
    const s = STRINGS.findIndex((x) => midi >= x.midi);
    return `${s}-${midi - STRINGS[s].midi}`;
  };

  useEffect(() => {
    if (!props.active) return;
    const down = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.repeat || e.ctrlKey || e.metaKey || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const i = KEYS.indexOf(e.key.toLowerCase());
      if (i < 0) return;
      e.preventDefault();
      const midi = 28 + i + (e.shiftKey ? 12 : 0);
      press(`k${i}`, midi, cellFor(midi));
    };
    const up = (e: KeyboardEvent) => { const i = KEYS.indexOf(e.key.toLowerCase()); if (i >= 0) lift(`k${i}`); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    window.addEventListener('blur', stopAll);
    return () => {
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up);
      window.removeEventListener('blur', stopAll);
    };
  }, [props.active, press, lift, stopAll]);

  useEffect(() => { if (!props.active) { setWalking(false); stopAll(); } }, [props.active, stopAll]);
  useEffect(() => { setNotes([]); }, [props.clearNonce]);

  useEffect(() => {
    if (!walking) return;
    let i = 0;
    const tick = () => {
      const ctx = p.current.ensureCtx();
      const midi = WALK[i % WALK.length];
      playKontrabass(ctx, p.current.getDest(), midi, i % 4 === 0 ? 0.95 : 0.75, ctx.currentTime, 'pizz', (60 / props.bpm) * 1.15);
      animate(midi, 'pizz', (60 / props.bpm) * 800);
      setLit(cellFor(midi)); setNotes((n) => [...n.slice(-15), midi]);
      i++;
    };
    tick();
    const id = window.setInterval(tick, 60000 / props.bpm);
    return () => { window.clearInterval(id); setLit(null); };
  }, [walking, props.bpm]);

  useEffect(() => {
    const n = props.playback;
    if (props.active && n) animate(n.midi, n.tech, Math.max(250, n.dur * 1000));
  }, [props.playback?.n]);

  const chip = (on: boolean) => `px-4 py-2.5 rounded-xl font-bold text-sm border transition active:scale-95 ${on
    ? 'bg-[var(--amber)] text-black border-[var(--amber)]' : 'bg-[var(--panel2)] border-[var(--line)]'}`;

  return (
    <section className="mt-4 rounded-2xl border border-[var(--line)] bg-[var(--panel)] p-3 sm:p-4" aria-label="Kontrabass">
      <div className="flex flex-wrap gap-2 items-center mb-3">
        {([['pizz', 'Pizzicato'], ['arco', 'Arco (Bogen)'], ['slap', 'Slap']] as const).map(([id, label]) => (
          <button key={id} className={chip(tech === id)} aria-pressed={tech === id}
            onClick={() => { stopAll(); setTech(id); props.ensureCtx(); }}>{label}</button>
        ))}
        <button className={`${chip(walking)} ml-auto`} aria-pressed={walking}
          onClick={() => { props.ensureCtx(); setWalking(!walking); }}>
          {walking ? '■ Stopp' : '▶ Walking Bass (Blues in F)'}
        </button>
      </div>

      <BassFigure anim={anim}
        onPlay={(id, s, pos) => { setWalking(false); press(id, STRINGS[s].midi + pos, `${s}-${pos}`); }}
        onRelease={lift} />

      <div className="overflow-x-auto rounded-xl border-4 border-[#5a2d0c]" style={{ background: 'linear-gradient(#24160d,#0f0906)' }}>
        <div className="min-w-[760px]">
          {STRINGS.map((s, si) => (
            <div key={s.name} className="grid" style={{ gridTemplateColumns: `repeat(${POSITIONS},minmax(0,1fr))` }}>
              {Array.from({ length: POSITIONS }, (_, pos) => {
                const cell = `${si}-${pos}`; const midi = s.midi + pos;
                return (
                  <button key={pos} aria-label={`${s.name}-Saite, ${kbName(midi)}`}
                    className="relative h-16 touch-none select-none flex items-center justify-center"
                    style={{ borderRight: pos === 0 ? '5px solid #e8d8b0' : '1px dashed rgba(255,255,255,.12)' }}
                    onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); press(`p${e.pointerId}`, midi, cell); }}
                    onPointerUp={(e) => lift(`p${e.pointerId}`)} onPointerCancel={(e) => lift(`p${e.pointerId}`)}>
                    <span className="absolute left-0 right-0 top-1/2" style={{ height: si + 2, background: lit === cell ? '#ffb020' : '#b9a37a' }} />
                    <span className={`relative mono text-[11px] font-bold rounded-full px-2 py-1 ${lit === cell
                      ? 'bg-[var(--amber)] text-black' : 'bg-black/80 text-[#e8d8b0]'}`}>{kbName(midi)}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <p className="mt-3 mono text-sm min-h-[1.5rem]" aria-live="polite">{notes.map(kbName).join(' · ')}</p>
      <p className="mt-1 text-xs text-[var(--muted)]">
        Den Kontrabass selbst oder das Griffbrett darunter antippen bzw. anklicken; Ziehen spielt Läufe, unten am Steg zupfst du die zuletzt gegriffene Lage. Oder Tasten A W S E D F T G Z H U J K (ab E1, mit Shift eine Oktave höher). Bei Arco klingt der Ton, solange du hältst.
      </p>
    </section>
  );
}
