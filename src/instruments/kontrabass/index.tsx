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

export function KontrabassMode(props: {
  active: boolean;
  ensureCtx: () => AudioContext;
  getDest: () => AudioNode;
  bpm: number;
  clearNonce: number;
  onRecord: (n: KbNote) => void;
}) {
  const [tech, setTech] = useState<KbTech>('pizz');
  const [lit, setLit] = useState<string | null>(null);
  const [notes, setNotes] = useState<number[]>([]);
  const [walking, setWalking] = useState(false);
  const held = useRef(new Map<string, () => void>());
  const p = useRef(props); p.current = props;

  const stopAll = useCallback(() => { held.current.forEach((s) => s()); held.current.clear(); setLit(null); }, []);

  const press = useCallback((id: string, midi: number, cell: string) => {
    const ctx = p.current.ensureCtx();
    held.current.get(id)?.();
    held.current.set(id, playKontrabass(ctx, p.current.getDest(), midi, 0.9, ctx.currentTime, tech));
    setLit(cell); setNotes((n) => [...n.slice(-15), midi]);
    p.current.onRecord({ midi, vel: 0.9, tech, dur: tech === 'arco' ? 0.8 : 0.5 });
  }, [tech]);
  const lift = useCallback((id: string) => {
    held.current.get(id)?.(); held.current.delete(id); setLit(null);
  }, []);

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
      setLit(cellFor(midi)); setNotes((n) => [...n.slice(-15), midi]);
      i++;
    };
    tick();
    const id = window.setInterval(tick, 60000 / props.bpm);
    return () => { window.clearInterval(id); setLit(null); };
  }, [walking, props.bpm]);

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
        Griffbrett antippen oder Tasten A W S E D F T G Z H U J K (ab E1, mit Shift eine Oktave höher). Bei Arco klingt der Ton, solange du hältst.
      </p>
    </section>
  );
}
