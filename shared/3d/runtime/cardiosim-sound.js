// The sound of the heart for the «МурМур» ("Murmur") mode of the 3D window: the two tones and a murmur, written from the
// same timeline of beats as the ECG and the heart (plan Docs/plans/2026-12-3d-window-ecg-and-orchestra.md §8, step O3).
//
//   parseSounds(raw)                        pure: `sounds` of heart.ecg.json -> the tones and the murmurs to choose from
//   heartSoundTrack(rhythm, sounds, a, b)   pure: the beats of a stretch of the timeline -> when each tone comes, ms
//   murmurLevel(track, murmur, tMs)         pure: how loud the murmur is at a moment, 0..1
//   HeartSoundSynth                         samples: render() writes a stretch of the timeline as sound
//
// A tone starts at its moment of the timeline and lasts as long as in life, however slowly the heart is shown, so slow
// motion does not lower its pitch; a murmur fills its part of the cycle, as long as that takes. The page and the
// Windows app play what render() writes (the C# mirror: HeartSound.cs); the noise is the same in both, sample by sample.
// Everything here is a draft until a cardiologist has heard it.

import { clamp } from './cardiosim3d.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v) => (typeof v === 'string' && v.trim() ? v : null);
const pair = (v) => (Array.isArray(v) && v.length === 2 && v.every((x) => num(x) > 0) ? [...v] : null);

export const MURMUR_PHASES = ['systole', 'diastole'];
export const MURMUR_SHAPES = ['plateau', 'diamond', 'decrescendo', 'crescendo'];

/** `sounds` of heart.ecg.json -> { tone1, tone2, murmurs: [{ key, nameEn, nameRu, phase, ... }] }, or null without one. */
export function parseSounds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const tone = (t, at) => {
    const hz = pair(t?.hz);
    return hz && num(t.durMs) > 0 ? { atMs: num(t[at]) ?? 0, durMs: t.durMs, hz, gain: num(t.gain) ?? 0.8 } : null;
  };
  const tone1 = tone(raw.tone1, 'afterQrsMs'), tone2 = tone(raw.tone2, 'beforeTEndMs');
  if (!tone1 || !tone2) return null;
  const murmurs = [];
  for (const m of Array.isArray(raw.murmurs) ? raw.murmurs : []) {
    const key = text(m?.key);
    if (!key || murmurs.some((x) => x.key === key)) continue;
    const band = pair(m.band);
    const heard = MURMUR_PHASES.includes(m.phase) && band && band[1] > band[0];
    if (!heard && m.phase !== undefined) continue;
    murmurs.push({
      key, nameEn: text(m.name_en) ?? key, nameRu: text(m.name_ru) ?? key,
      phase: heard ? m.phase : null, from: clamp(num(m.from) ?? 0, 0, 1), to: clamp(num(m.to) ?? 1, 0, 1),
      shape: MURMUR_SHAPES.includes(m.shape) ? m.shape : 'plateau', band, gain: heard ? num(m.gain) ?? 0.5 : 0,
      tone1: num(m.tone1) ?? 1, tone2: num(m.tone2) ?? 1,
    });
  }
  return { tone1, tone2, murmurs };
}

/**
 * The beats whose ventricles contract between fromMs and toMs of the timeline, each as { s1, s2, next }: the first tone
 * (the mitral and tricuspid valves shut), the second (the aortic and pulmonary valves shut) and the first tone of the
 * beat after it. A beat that comes before the second tone of the one before leaves it out: s2 is null.
 * Ventricles that fibrillate make no tones.
 */
export function heartSoundTrack(rhythm, sounds, fromMs, toMs) {
  const list = [];
  for (const b of rhythm.beats) {
    if (!b.ventricles || b.atMs + b.toMs < fromMs - 1500 || b.atMs > toMs + 3000) continue;
    const s1 = b.atMs + b.qrsOnMs + sounds.tone1.atMs;
    list.push({ s1, s2: Math.max(b.atMs + b.tEndMs - sounds.tone2.atMs, s1 + 90), next: s1 + b.rrMs });
  }
  list.sort((a, b) => a.s1 - b.s1);
  for (let k = 0; k + 1 < list.length; k++) {
    list[k].next = list[k + 1].s1;
    if (list[k].s2 > list[k].next - 60) list[k].s2 = null;
  }
  return list.filter((b) => b.next >= fromMs && b.s1 <= toMs);
}

const smooth = (u) => { const c = clamp(u, 0, 1); return c * c * (3 - 2 * c); };

/** How loud a murmur is at tMs of the timeline, 0..1: its shape over its part of the phase it sounds in. */
export function murmurLevel(track, murmur, tMs) {
  if (!murmur?.phase) return 0;
  for (const b of track) {
    if (tMs < b.s1 || tMs >= b.next) continue;
    const s2 = b.s2 ?? b.next;
    const [a, z] = murmur.phase === 'systole' ? [b.s1, s2] : [s2, b.next];
    if (z - a < 40) return 0;
    const from = a + murmur.from * (z - a), to = a + murmur.to * (z - a);
    const u = (tMs - from) / Math.max(to - from, 1);
    if (u <= 0 || u >= 1) return 0;
    const ends = smooth(u / 0.08) * smooth((1 - u) / 0.08);
    if (murmur.shape === 'diamond') return Math.sin(Math.PI * u) ** 1.5;
    if (murmur.shape === 'decrescendo') return ends * (1 - 0.85 * u);
    if (murmur.shape === 'crescendo') return ends * (0.25 + 0.75 * u * u);
    return ends;
  }
  return 0;
}

/** One tone, msAfter it starts: two low partials and one higher, which small loudspeakers can still give, -1..1. */
function toneAt(tone, msAfter) {
  if (msAfter < 0 || msAfter >= tone.durMs) return 0;
  const s = msAfter / 1000, u = msAfter / tone.durMs;
  const envelope = smooth(u / 0.16) * (1 - smooth((u - 0.16) / 0.84));
  const w = 2 * Math.PI * s;
  return envelope * (0.5 * Math.sin(w * tone.hz[0]) + 0.35 * Math.sin(w * tone.hz[1]) + 0.3 * Math.sin(w * tone.hz[1] * 2.1));
}

/**
 * Writes the sound of the heart. Call render() for one block after another; what it writes joins up, as the noise and
 * its filter go on from block to block.
 */
export class HeartSoundSynth {
  constructor(sounds, sampleRate = 44100) {
    this.sounds = sounds;
    this.sampleRate = sampleRate;
    this.seed = 1;
    this.murmur = null;
    this.level = 0;
    this.setMurmur('none');
  }

  /** The murmur with this key from the next block on; one that is not in the list gives the tones alone. */
  setMurmur(key) {
    this.murmur = this.sounds.murmurs.find((m) => m.key === key) ?? null;
    this.stages = [[0, 0, 0, 0], [0, 0, 0, 0]];
    if (!this.murmur?.phase) return;
    // A band-pass filter twice over (Audio EQ Cookbook, constant peak gain)
    const [low, high] = this.murmur.band;
    const mid = Math.sqrt(low * high), q = mid / (high - low);
    const w = (2 * Math.PI * mid) / this.sampleRate, alpha = Math.sin(w) / (2 * q);
    this.filter = { b0: alpha / (1 + alpha), a1: (-2 * Math.cos(w)) / (1 + alpha), a2: (1 - alpha) / (1 + alpha) };
    // The noise loses power in the filter: bring it to about 0.3 on average again
    this.lift = 0.3 / Math.sqrt((1 / 3) * ((1.22 * (high - low)) / (this.sampleRate / 2)));
  }

  /** The next sample of the noise, -1..1 (a linear congruential generator, the same in C#). */
  noise() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 2147483648 - 1;
  }

  /** The noise as the murmur colours it. */
  coloured() {
    let x = this.noise();
    for (const z of this.stages) {
      const y = this.filter.b0 * (x - z[1]) - this.filter.a1 * z[2] - this.filter.a2 * z[3];
      z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y;
      x = y;
    }
    return x * this.lift;
  }

  /**
   * Fills `out` with the sound from fromMs of the timeline on, which moves `speed` ms per ms heard; -1..1.
   * `track` is heartSoundTrack() of at least that stretch and the 300 ms before it.
   */
  render(out, track, fromMs, speed = 1) {
    const { tone1, tone2 } = this.sounds;
    const step = (1000 / this.sampleRate) * speed;
    const m = this.murmur;
    for (let n = 0; n < out.length; n++) {
      const t = fromMs + n * step;
      let v = 0;
      for (const b of track) {
        if (b.s1 > t) break;
        v += (m?.tone1 ?? 1) * tone1.gain * toneAt(tone1, (t - b.s1) / speed);
        if (b.s2 !== null && b.s2 <= t) v += (m?.tone2 ?? 1) * tone2.gain * toneAt(tone2, (t - b.s2) / speed);
      }
      if (m?.phase) v += m.gain * murmurLevel(track, m, t) * this.coloured();
      out[n] = clamp(0.8 * v, -1, 1);
    }
    return out;
  }
}
