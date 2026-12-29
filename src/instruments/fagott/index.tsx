import React, { useCallback, useEffect, useRef, useState } from 'react';

export type FgTech = 'legato' | 'staccato' | 'vibrato';
export interface FgNote { midi: number; vel: number; tech: FgTech; dur: number; ago: number }

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const name = (m: number) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
const LOW = 34; // Bb1, tiefster Ton des Fagotts
const RANGE = Array.from({ length: 39 }, (_, i) => LOW + i); // bis C5
const KEYS = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'z', 'h', 'u', 'j', 'k']; // ab C2, QWERTZ
// Grieg, "In der Halle des Bergkönigs" (gemeinfrei)
const THEME = [35, 37, 38, 40, 42, 38, 42, 42, 41, 37, 41, 41, 40, 36, 40, 40, 35, 37, 38, 40, 42, 38, 42, 47, 45, 42, 38, 42, 45, 45, 45, 45];

/** Spielt einen Ton. Ohne dur klingt er, bis die zurückgegebene Funktion aufgerufen wird. */
export function playFagott(ctx: BaseAudioContext, dest: AudioNode, midi: number, vel: number,
  t: number, tech: FgTech, dur?: number): () => void {
  const f = 440 * Math.pow(2, (midi - 69) / 12);
  const length = tech === 'staccato' ? Math.min(dur ?? 0.18, 0.18) : dur;
  const amp = ctx.createGain(); amp.connect(dest);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200; lp.connect(amp);
  // Formanten um 500 und 1150 Hz geben den näselnden Fagott-Charakter
  const mix = ctx.createGain();
  const dry = ctx.createGain(); dry.gain.value = 0.35; mix.connect(dry); dry.connect(lp);
  [[500, 4, 1.1], [1150, 6, 0.5]].forEach(([freq, q, level]) => {
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
    const g = ctx.createGain(); g.gain.value = level; mix.connect(bp); bp.connect(g); g.connect(lp);
  });
  const oscs: OscillatorNode[] = [];
  ([['sawtooth', 0.6], ['square', 0.22]] as const).forEach(([type, level]) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = type; o.frequency.value = f; g.gain.value = level; o.connect(g); g.connect(mix); o.start(t); oscs.push(o);
  });
  const lfo = ctx.createOscillator(); const depth = ctx.createGain();
  lfo.frequency.value = 5.2; depth.gain.value = f * (tech === 'vibrato' ? 0.012 : 0.002);
  lfo.connect(depth); oscs.forEach((o) => depth.connect(o.frequency)); lfo.start(t); oscs.push(lfo);
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(0.5 * Math.max(0.05, vel), t + (tech === 'staccato' ? 0.015 : 0.05));

  const release = (at: number) => {
    amp.gain.setTargetAtTime(0.0001, at, 0.04);
    oscs.forEach((o) => { try { o.stop(at + 0.3); } catch { /* schon gestoppt */ } });
  };
  if (length !== undefined) { release(t + length); return () => {}; }
  return () => release(Math.max(ctx.currentTime, t + 0.08));
}

type Anim = { midi: number; n: number; on: boolean } | null;

export function FagottMode(props: {
  active: boolean;
  ensureCtx: () => AudioContext;
  getDest: () => AudioNode;
  bpm: number;
  clearNonce: number;
  playback?: { midi: number; dur: number; n: number } | null;
  onRecord: (n: FgNote) => void;
}) {
  const [tech, setTech] = useState<FgTech>('legato');
  const [anim, setAnim] = useState<Anim>(null);
  const [notes, setNotes] = useState<number[]>([]);
  const [demo, setDemo] = useState(false);
  const held = useRef(new Map<string, { stop: () => void; midi: number; at: number; tech: FgTech }>());
  const touching = useRef(new Map<number, number>());
  const timer = useRef(0);
  const p = useRef(props); p.current = props;

  const animate = useCallback((midi: number, ms?: number) => {
    window.clearTimeout(timer.current);
    setAnim((a) => ({ midi, n: (a?.n ?? 0) + 1, on: true }));
    if (ms) timer.current = window.setTimeout(() => setAnim((a) => a && { ...a, on: false }), ms);
  }, []);

  // Beim Loslassen wird mit der echten Haltedauer aufgenommen
  const lift = useCallback((id: string) => {
    const h = held.current.get(id);
    if (!h) return;
    h.stop(); held.current.delete(id);
    const ago = (performance.now() - h.at) / 1000;
    p.current.onRecord({ midi: h.midi, vel: 0.9, tech: h.tech, dur: h.tech === 'staccato' ? 0.18 : Math.max(0.1, ago), ago });
    if (!held.current.size) setAnim((a) => a && { ...a, on: false });
  }, []);
  const stopAll = useCallback(() => { Array.from(held.current.keys()).forEach(lift); touching.current.clear(); }, [lift]);

  const press = useCallback((id: string, midi: number) => {
    const ctx = p.current.ensureCtx();
    lift(id);
    setDemo(false);
    held.current.set(id, { stop: playFagott(ctx, p.current.getDest(), midi, 0.9, ctx.currentTime, tech), midi, at: performance.now(), tech });
    animate(midi);
    setNotes((n) => [...n.slice(-15), midi]);
  }, [tech, lift, animate]);

  useEffect(() => {
    if (!props.active) return;
    const down = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.repeat || e.ctrlKey || e.metaKey || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const i = KEYS.indexOf(e.key.toLowerCase());
      if (i < 0) return;
      e.preventDefault();
      press(`k${i}`, 36 + i + (e.shiftKey ? 12 : 0));
    };
    const up = (e: KeyboardEvent) => { const i = KEYS.indexOf(e.key.toLowerCase()); if (i >= 0) lift(`k${i}`); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', stopAll);
    return () => {
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', stopAll);
    };
  }, [props.active, press, lift, stopAll]);

  useEffect(() => { if (!props.active) { setDemo(false); stopAll(); } }, [props.active, stopAll]);
  useEffect(() => { setNotes([]); }, [props.clearNonce]);
  useEffect(() => {
    const n = props.playback;
    if (props.active && n) animate(n.midi, Math.max(180, n.dur * 1000));
  }, [props.playback?.n]);

  useEffect(() => {
    if (!demo) return;
    let i = 0;
    const step = 30 / props.bpm;
    const tick = () => {
      const ctx = p.current.ensureCtx();
      const midi = THEME[i++ % THEME.length];
      playFagott(ctx, p.current.getDest(), midi, 0.85, ctx.currentTime, 'staccato');
      animate(midi, step * 700);
    };
    tick();
    const id = window.setInterval(tick, step * 1000);
    return () => window.clearInterval(id);
  }, [demo, props.bpm, animate]);

  const pointer = (e: React.PointerEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-midi]');
    const midi = Number(el?.getAttribute('data-midi'));
    if (!midi || touching.current.get(e.pointerId) === midi) return;
    touching.current.set(e.pointerId, midi);
    press(`p${e.pointerId}`, midi);
  };
  const end = (e: React.PointerEvent) => { touching.current.delete(e.pointerId); lift(`p${e.pointerId}`); };
  const handlers = {
    onPointerDown: (e: React.PointerEvent<Element>) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); pointer(e); },
    onPointerMove: (e: React.PointerEvent) => { if (touching.current.has(e.pointerId)) pointer(e); },
    onPointerUp: end, onPointerCancel: end,
  };

  const on = !!anim?.on;
  // Drei Klappenreihen mit je 13 Tönen, tief (links) bis hoch (rechts)
  const spot = (midi: number) => {
    const i = midi - LOW; const col = Math.floor(i / 13);
    return { x: 66 + col * 34, y: 84 + (12 - (i % 13)) * 18 };
  };
  const at = spot(anim?.midi ?? 48);
  const chip = (active: boolean) => `px-4 py-2.5 rounded-xl font-bold text-sm border transition active:scale-95 ${active
    ? 'bg-[var(--amber)] text-black border-[var(--amber)]' : 'bg-[var(--panel2)] border-[var(--line)]'}`;

  return (
    <section className="mt-4 rounded-2xl border border-[var(--line)] bg-[var(--panel)] p-3 sm:p-4" aria-label="Fagott">
      <style>{`
@keyframes fg-puff { from { transform: translateY(0) scale(.5); opacity: .9 } to { transform: translateY(-26px) scale(1.6); opacity: 0 } }
@keyframes fg-reed { 50% { transform: translateY(1.5px) } }
@keyframes fg-sway { 50% { transform: rotate(1.2deg) } }
@media (prefers-reduced-motion: reduce) { .fg-fig * { animation: none !important } }`}</style>
      <div className="flex flex-wrap gap-2 items-center mb-3">
        {([['legato', 'Legato'], ['staccato', 'Staccato'], ['vibrato', 'Vibrato']] as const).map(([id, label]) => (
          <button key={id} className={chip(tech === id)} aria-pressed={tech === id}
            onClick={() => { stopAll(); setTech(id); props.ensureCtx(); }}>{label}</button>
        ))}
        <button className={`${chip(demo)} ml-auto`} aria-pressed={demo}
          onClick={() => { props.ensureCtx(); setDemo(!demo); }}>{demo ? '■ Stopp' : '▶ Halle des Bergkönigs'}</button>
      </div>

      <svg viewBox="0 0 200 360" className="fg-fig mx-auto mb-3 block h-[30rem] max-w-full touch-none select-none cursor-pointer"
        role="group" aria-label="Spielbares Fagott" {...handlers}>
        <g style={{ transformOrigin: '100px 340px', animation: on ? 'fg-sway 1.6s ease-in-out infinite' : undefined }}>
          <rect x="54" y="30" width="44" height="300" rx="14" fill="#7a2418" stroke="#3d0f09" strokeWidth="3" />
          <rect x="96" y="66" width="52" height="264" rx="14" fill="#8c2c1c" stroke="#3d0f09" strokeWidth="3" />
          <rect x="54" y="306" width="94" height="36" rx="16" fill="#6b1f14" stroke="#c9ccd4" strokeWidth="4" />
          <rect x="54" y="30" width="44" height="12" fill="#e8d8b0" />
          <path d="M122 66C122 30 150 26 176 44" fill="none" stroke="#c9ccd4" strokeWidth="5" />
          <path d="M175 40l18 8-4 9-17-10z" fill="#d9b872" style={{ animation: on ? 'fg-reed .08s linear infinite' : undefined }} />
          {RANGE.map((m) => {
            const k = spot(m); const lit = on && anim!.midi === m;
            return (
              <g key={m} data-midi={m}>
                <rect x={k.x - 17} y={k.y - 9} width="34" height="18" fill="transparent" />
                <circle cx={k.x} cy={k.y} r="8" fill={lit ? '#ffb020' : '#d5d8e0'} stroke="#555a66" />
                <text x={k.x} y={k.y + 2.5} textAnchor="middle" fontSize="6.5" fontWeight="bold" fill="#111">{name(m)}</text>
              </g>
            );
          })}
        </g>
        {/* Hände: die spielende Hand wandert zur Klappe */}
        <g style={{ pointerEvents: 'none' }} fill="#e0ac85">
          {[{ left: true, y: at.x < 100 ? at.y : 250 }, { left: false, y: at.x >= 100 ? at.y : 150 }].map((h) => {
            const playing = on && (h.left ? at.x < 100 : at.x >= 100);
            const tip = playing ? at.x + (h.left ? -9 : 9) : h.left ? 52 : 150;
            return (
              <g key={String(h.left)} style={{ transform: `translateY(${h.y}px)`, transition: 'transform .1s ease-out' }}>
                <ellipse cx={h.left ? 30 : 176} cy="8" rx="15" ry="11" />
                <path d={`M${h.left ? 38 : 168} 6L${tip} 2`} stroke="#e0ac85" strokeWidth="7" strokeLinecap="round" />
              </g>
            );
          })}
        </g>
        {on && [0, 1, 2].map((i) => (
          <circle key={`${anim!.n}-${i}`} cx={66 + i * 10} cy="24" r="4" fill="#ffd27a"
            style={{ transformBox: 'fill-box', transformOrigin: 'center', animation: `fg-puff .9s ${i * 0.2}s ease-out infinite both`, pointerEvents: 'none' }} />
        ))}
      </svg>

      <div className="grid gap-1 touch-none select-none" style={{ gridTemplateColumns: 'repeat(13,minmax(0,1fr))' }} {...handlers}>
        {RANGE.map((m) => (
          <button key={m} data-midi={m} aria-label={name(m)}
            className={`h-10 rounded-md mono text-[10px] font-bold border border-[var(--line)] ${on && anim!.midi === m ? 'bg-[var(--amber)] text-black' : 'bg-[var(--panel2)]'}`}
            onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); press('btn', m); } }}
            onKeyUp={() => lift('btn')} onBlur={() => lift('btn')}>{name(m)}</button>
        ))}
      </div>

      <p className="mt-3 mono text-sm min-h-[1.5rem]" aria-live="polite">{notes.map(name).join(' · ')}</p>
      <p className="mt-1 text-xs text-[var(--muted)]">
        Klappen am Fagott oder die Tonfelder antippen bzw. anklicken, Ziehen spielt Läufe. Tasten A W S E D F T G Z H U J K (ab C2, mit Shift eine Oktave höher).
      </p>
    </section>
  );
}
