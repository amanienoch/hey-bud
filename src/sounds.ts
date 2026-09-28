type SoundName = 'move' | 'capture' | 'check' | 'lowtime' | 'gameend';

let audioCtx: AudioContext | null = null;

function ensureCtx(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctor =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

function tone(
  ctx: AudioContext,
  freq: number,
  start: number,
  dur: number,
  type: OscillatorType,
  peak: number,
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t0 = ctx.currentTime + start;
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(peak, t0 + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

export function playSound(name: SoundName, muted: boolean) {
  if (muted) return;
  const ctx = ensureCtx();
  if (!ctx) return;
  switch (name) {
    case 'move':
      tone(ctx, 520, 0, 0.08, 'triangle', 0.25);
      break;
    case 'capture':
      tone(ctx, 240, 0, 0.1, 'square', 0.18);
      tone(ctx, 160, 0.04, 0.12, 'square', 0.14);
      break;
    case 'check':
      tone(ctx, 660, 0, 0.09, 'sine', 0.22);
      tone(ctx, 880, 0.11, 0.13, 'sine', 0.22);
      break;
    case 'lowtime':
      tone(ctx, 1000, 0, 0.07, 'sine', 0.18);
      break;
    case 'gameend':
      [523, 659, 784].forEach((freq, i) => tone(ctx, freq, i * 0.13, 0.28, 'sine', 0.2));
      break;
  }
}
