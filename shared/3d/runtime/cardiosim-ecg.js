// CardioSimulator ECG engine for the 3D heart: the twelve leads, written from beat events.
//
// The heart and the ECG are two drawings of one list of beat events (plan
// Docs/plans/2026-12-3d-window-ecg-and-orchestra.md §3, step E1). A beat event says when an impulse starts,
// where it is born and what state the muscle is in; the trace and the point on the heart are both read
// from it, so neither is the source of the other and they cannot drift apart.
//
//   parseEcgRules(json)          pure: heart.ecg.json -> the normal beat per lead, the axes, the places a beat starts
//   beatTiming(rrMs, nodes, o)   pure: when the waves of one beat come, ms after the SA node fires
//   makeBeat(rules, event)       pure: one beat event -> its waves in every independent lead
//   beatValue(beat, lead, tMs)   pure: one independent lead of one beat, mV, at a moment of the timeline
//   leadsFrom(independent)       pure: all twelve leads from I, II and V1-V6 (Einthoven, Goldberger)
//   EcgRhythm                    the timeline: sinus beats at a rate that may change, beats born elsewhere
//   markerAt(nodes, ms, timing)  pure: where the point on the heart is and how bright
//
// Pure functions only, no Three.js. Kept out of cardiosim3d.js so that the apps that copy that file alone
// (Android) keep working until they take this one too; it imports from cardiosim3d.js, never the other way.
// The C# mirror (Win/src/CardioSimulator.Core/Domain, step E2) must agree with runtime/ecg.reference.json.

import { buildEcgTiming, clamp, conductionStageAt, sampleConduction } from './cardiosim3d.js';

// --------------------------------------------------------------------------- leads

/** The leads the engine computes itself; the other four limb leads follow from I and II. */
export const INDEPENDENT_LEADS = ['I', 'II', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
/** The standard twelve, in the order an ECG shows them. */
export const STANDARD_LEADS = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
/** The parts of one beat that have a size of their own in every lead. */
export const ECG_WAVES = ['P', 'Q', 'R', 'S', 'T', 'ST'];
const CHEST = INDEPENDENT_LEADS.slice(2);
const REACH_AHEAD_MS = 400;
const REACH_BACK_MS = 3000;
const FOOT = 4; // widths (sigma) before its peak at which a wave starts to show
const VENTRICULAR_WAVES = ['Q', 'R', 'S', 'T', 'ST'];

/**
 * III, aVR, aVL and aVF from I and II, as DerivedLeads.CombineIII_aVR_aVL_aVF in the Windows app does, so
 * the limb leads can never contradict each other: III = II - I, aVR + aVL + aVF = 0.
 */
export function derivedLimbLeads(i, ii) {
  return { III: ii - i, aVR: -(i + ii) / 2, aVL: i - ii / 2, aVF: ii - i / 2 };
}

/** All twelve leads from the independent ones ({ I, II, V1 ... V6 }, mV). */
export function leadsFrom(v) {
  return { I: v.I, II: v.II, ...derivedLimbLeads(v.I, v.II), V1: v.V1, V2: v.V2, V3: v.V3, V4: v.V4, V5: v.V5, V6: v.V6 };
}

// --------------------------------------------------------------------------- heart.ecg.json

/** The lead axes the vectors are projected on: those of the lead scheme of the model (heart.build.json `leads`). */
export const DEFAULT_ECG_AXES = {
  frontal: { I: 0, II: 60 },
  horizontal: { V1: 127, V2: 86, V3: 70, V4: 54, V5: 26, V6: 0 },
  chestGain: 1.5,
};

/**
 * Lead II of the beat the 3D window drew before this engine (buildEcgTiming / ecgSampleAt). A file without
 * leads keeps it, so the window shows what it always did.
 */
export const FALLBACK_LEAD_II = { P: 0.15, Q: -0.07, R: 1.0, S: -0.22, T: 0.26, ST: 0 };

/** Where in a sinus beat a beat born elsewhere starts: a node of the conduction system, the P wave or the QRS. */
export const ORIGIN_STARTS = ['sa', 'atria', 'av', 'his', 'bundles', 'purkinje', 'apex', 'P', 'QRS'];

const zeroWaves = () => Object.fromEntries(ECG_WAVES.map((w) => [w, 0]));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v) => (typeof v === 'string' && v.trim() ? v : null);

/** A vector of the heart [left, down, front] (mV) as seen by every independent lead. */
export function projectVector([x, y, z], axes = DEFAULT_ECG_AXES) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const out = {};
  for (const lead of ['I', 'II']) {
    const a = rad(axes.frontal[lead]);
    out[lead] = x * Math.cos(a) + y * Math.sin(a);
  }
  for (const lead of CHEST) {
    const b = rad(axes.horizontal[lead]);
    out[lead] = (x * Math.cos(b) + z * Math.sin(b)) * axes.chestGain;
  }
  return out;
}

/** One wave as the file gives it -> { lead: mV } for every independent lead; undefined for "as normal". */
function readWave(value, axes) {
  if (value === undefined) return undefined;
  if (value === null) return Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, 0]));
  if (Array.isArray(value) && value.length === 3 && value.every((c) => num(c) !== null)) return projectVector(value, axes);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, num(value[l]) ?? 0]));
  }
  return undefined;
}

/**
 * Pure: heart.ecg.json (object or JSON text) -> { status, axes, leads, available, origins }.
 * `leads` is { I: { P, Q, R, S, T, ST }, ... } for the independent leads the file gives; `available` lists the
 * twelve that can be shown (the derived four need I and II). `origins` is a Map of the places a beat can be
 * born: { key, nameEn, nameRu, beatEn, beatRu, from, qrsMs, pAtMs, pSigmaMs, waves }, where `waves` holds, per
 * wave, the size in every independent lead, or nothing where the beat has the normal wave. A missing or broken
 * file gives lead II of the old one-lead strip and the sinus beat only.
 */
export function parseEcgRules(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { data = null; }
  }
  const ok = data && typeof data === 'object' && !Array.isArray(data) && data.version === 1;
  const axes = structuredClone(DEFAULT_ECG_AXES);
  if (ok && data.axes && typeof data.axes === 'object') {
    for (const l of ['I', 'II']) if (num(data.axes.frontal?.[l]) !== null) axes.frontal[l] = data.axes.frontal[l];
    for (const l of CHEST) if (num(data.axes.horizontal?.[l]) !== null) axes.horizontal[l] = data.axes.horizontal[l];
    if (num(data.axes.chestGain) !== null) axes.chestGain = data.axes.chestGain;
  }

  const leads = {};
  for (const lead of INDEPENDENT_LEADS) {
    const row = ok ? data.leads?.[lead] : null;
    if (!row || typeof row !== 'object') continue;
    leads[lead] = Object.fromEntries(ECG_WAVES.map((w) => [w, num(row[w]) ?? 0]));
  }
  if (!Object.keys(leads).length) leads.II = { ...FALLBACK_LEAD_II };
  const available = STANDARD_LEADS.filter((l) => (l in leads) || (['III', 'aVR', 'aVL', 'aVF'].includes(l) && leads.I && leads.II));

  const origins = new Map();
  const entries = ok && data.origins && typeof data.origins === 'object' ? Object.entries(data.origins) : [];
  for (const [key, o] of entries) {
    if (!o || typeof o !== 'object' || !ORIGIN_STARTS.includes(o.from)) continue;
    const waves = {};
    for (const w of ECG_WAVES) {
      const wave = readWave(o[w], axes);
      if (wave) waves[w] = wave;
    }
    origins.set(key, {
      key,
      nameEn: text(o.name_en) ?? key, nameRu: text(o.name_ru) ?? key,
      beatEn: text(o.beat_en) ?? text(o.name_en) ?? key, beatRu: text(o.beat_ru) ?? text(o.name_ru) ?? key,
      from: o.from,
      qrsMs: num(o.qrsMs),
      pAtMs: num(o.pAtMs),
      pSigmaMs: num(o.pSigmaMs),
      waves,
    });
  }
  if (!origins.has('sinus')) {
    origins.set('sinus', { key: 'sinus', nameEn: 'SA node', nameRu: 'СА-узел', beatEn: 'Sinus beat', beatRu: 'Синусовый комплекс',
      from: 'sa', qrsMs: null, pAtMs: null, pSigmaMs: null, waves: {} });
  }
  return { status: ok ? text(data.status) ?? 'draft' : 'missing', axes, leads, available, origins };
}

// --------------------------------------------------------------------------- one beat

/**
 * When the waves of one beat come, in ms after the SA node fires, for a beat that lasts rrMs. With the QRS of
 * normal width it is buildEcgTiming() itself, which the 3D window and the Windows app have always used. A wider
 * QRS (`qrsMs`: a beat born in a bundle branch or in the muscle) keeps its onset and moves the T wave back by
 * the extra width, as the QT interval grows with the QRS.
 */
export function beatTiming(rrMs, nodes = [], { qrsMs = null } = {}) {
  const base = buildEcgTiming(60000 / rrMs, nodes);
  const normalMs = Math.max(base.qrsOffMs - base.qrsOnMs, 40);
  if (qrsMs === null || qrsMs === undefined) return base;
  const dur = Math.max(qrsMs, 40);
  const k = dur / 90;
  const qrsOn = base.qrsOnMs;
  const qt = Math.max(400 * Math.cbrt(base.cycleMs / 1000), 220) + (dur - normalMs);
  const tSigma = clamp(0.16 * (qt - dur), 22, 55);
  const tMu = Math.max(qrsOn + qt - 1.9 * tSigma, qrsOn + dur + 40 + 2 * tSigma);
  return {
    ...base,
    qMu: qrsOn + 0.13 * dur, qSigma: 8 * k,
    rMu: qrsOn + 0.38 * dur, rSigma: 9.5 * k,
    sMu: qrsOn + 0.68 * dur, sSigma: 11 * k,
    tMu, tSigma,
    qrsOffMs: qrsOn + dur,
    tEndMs: tMu + 1.9 * tSigma,
  };
}

/**
 * The moment of a sinus beat (ms after the SA node fires) at which a beat born at `from` starts. The P wave and
 * the QRS start at the foot of their first wave, four widths before its peak, so a beat put into the trace
 * starts from the line it is drawn on and the trace does not jump.
 */
function startOf(from, timing, nodes) {
  if (from === 'P') return timing.pMu - FOOT * timing.pSigma;
  if (from === 'QRS') return Math.min(timing.qMu - FOOT * timing.qSigma, timing.rMu - FOOT * timing.rSigma, timing.sMu - FOOT * timing.sSigma);
  const node = nodes.find((n) => n.key === from);
  if (node) return node.arrivalMs;
  return { sa: 0, atria: 60, av: 100, his: 170, bundles: 190, purkinje: 210, apex: 245 }[from] ?? 0;
}

const smooth = (u, a, b) => (u <= a ? 0 : u >= b ? 1 : ((u - a) / (b - a)) ** 2 * (3 - 2 * (u - a) / (b - a)));

/**
 * Pure: one beat event -> the beat as the trace and the heart read it.
 *   event: { atMs, origin = 'sinus', rrMs, ventricles = true }
 *   changes: what the state of the muscle does to the waves, applied in order (infarct, hypertrophy: steps C1,
 *     O1), each { scale: { wave: { lead: factor } }, add: { wave: vector | { lead: mV } } }.
 * The result holds the times of its waves in ms after atMs (`waves`, `st`, `qrsOnMs`, `qrsOffMs`, `tEndMs`),
 * their sizes in every independent lead (`amp`), the timing on the scale of a sinus beat (`timing`, for the
 * heart: `shiftMs` is where on that scale this beat starts) and how far it reaches (`fromMs`, `toMs`).
 * With `ventricles` false the beat is a P wave that did not reach the ventricles.
 */
export function makeBeat(rules, event, nodes = [], changes = []) {
  const origin = rules.origins.get(event.origin) ?? rules.origins.get('sinus');
  const rrMs = clamp(event.rrMs ?? 800, 200, 3000);
  const timing = beatTiming(rrMs, nodes, { qrsMs: origin.qrsMs });
  const shiftMs = startOf(origin.from, timing, nodes);
  const at = (mu) => mu - shiftMs;

  const waves = {
    P: origin.pAtMs !== null ? { mu: origin.pAtMs, sigma: origin.pSigmaMs ?? timing.pSigma } : { mu: at(timing.pMu), sigma: timing.pSigma },
    Q: { mu: at(timing.qMu), sigma: timing.qSigma },
    R: { mu: at(timing.rMu), sigma: timing.rSigma },
    S: { mu: at(timing.sMu), sigma: timing.sSigma },
    T: { mu: at(timing.tMu), sigma: timing.tSigma },
  };
  const st = { up0: waves.S.mu, up1: at(timing.qrsOffMs), down0: waves.T.mu, down1: at(timing.tEndMs) };

  const amp = {};
  for (const lead of Object.keys(rules.leads)) {
    amp[lead] = {};
    for (const w of ECG_WAVES) amp[lead][w] = origin.waves[w]?.[lead] ?? rules.leads[lead][w];
  }
  for (const change of changes) applyChange(amp, change, rules.axes);
  const ventricles = event.ventricles !== false;
  if (!ventricles) for (const lead of Object.keys(amp)) for (const w of VENTRICULAR_WAVES) amp[lead][w] = 0;

  const reach = Object.values(waves).map((g) => [g.mu - 6 * g.sigma, g.mu + 6 * g.sigma]);
  return {
    atMs: event.atMs,
    origin: origin.key,
    rrMs,
    ventricles,
    timing,
    shiftMs,
    waves,
    st,
    amp,
    qrsOnMs: at(timing.qrsOnMs),
    qrsOffMs: at(timing.qrsOffMs),
    tEndMs: at(timing.tEndMs),
    // When the ventricular part starts to show on the trace: up to here the beat can still give it up
    ventriclesFromMs: Math.min(...VENTRICULAR_WAVES.slice(0, 4).map((w) => waves[w].mu - 5 * waves[w].sigma), st.up0),
    fromMs: Math.min(...reach.map((r) => r[0])),
    toMs: Math.max(...reach.map((r) => r[1]), st.down1),
  };
}

/** Changes the sizes of a beat's waves in place: first the factors, then the additions. */
export function applyChange(amp, change, axes = DEFAULT_ECG_AXES) {
  for (const [w, perLead] of Object.entries(change?.scale ?? {})) {
    if (!ECG_WAVES.includes(w)) continue;
    for (const [lead, f] of Object.entries(perLead ?? {})) if (amp[lead] && num(f) !== null) amp[lead][w] *= f;
  }
  for (const [w, value] of Object.entries(change?.add ?? {})) {
    if (!ECG_WAVES.includes(w)) continue;
    const add = readWave(value, axes);
    if (!add) continue;
    for (const lead of Object.keys(amp)) amp[lead][w] += add[lead] ?? 0;
  }
  return amp;
}

/** One independent lead of one beat at tMs of the timeline, mV; 0 for a lead the rules do not give. */
export function beatValue(beat, lead, tMs) {
  const u = tMs - beat.atMs;
  const a = beat.amp[lead];
  if (!a || u < beat.fromMs || u > beat.toMs) return 0;
  let v = 0;
  for (const w of ['P', 'Q', 'R', 'S', 'T']) {
    if (!a[w]) continue;
    const { mu, sigma } = beat.waves[w];
    const d = u - mu;
    v += a[w] * Math.exp(-(d * d) / (2 * sigma * sigma));
  }
  if (a.ST) v += a.ST * smooth(u, beat.st.up0, beat.st.up1) * (1 - smooth(u, beat.st.down0, beat.st.down1));
  return v;
}

/** What the point on the trace is writing in a beat at localMs after it starts. */
export function waveAt(beat, localMs) {
  const p = beat.waves.P;
  const hasP = Object.values(beat.amp).some((a) => a.P);
  const pFrom = p.mu - 2.5 * p.sigma, pTo = p.mu + 2.5 * p.sigma;
  const inQrs = beat.ventricles && localMs >= beat.qrsOnMs && localMs < beat.qrsOffMs;
  if (hasP && !inQrs && localMs >= pFrom && localMs < pTo) return 'P';
  if (!beat.ventricles) return 'TP';
  if (localMs < beat.qrsOnMs) return hasP && localMs >= pTo ? 'PR' : 'TP';
  if (localMs < beat.qrsOffMs) return 'QRS';
  const t = beat.waves.T;
  if (localMs < t.mu - 1.9 * t.sigma) return 'ST';
  if (localMs < beat.tEndMs) return 'T';
  return 'TP';
}

// --------------------------------------------------------------------------- the timeline

/**
 * A timeline of beats in ms. Sinus beats come at the rate that is set; a beat born elsewhere can be put in.
 * The trace at any moment is the sum of the beats that reach it, so it stays continuous when the rate changes
 * or a beat of another origin comes: what is changed are beats that have not started yet.
 *
 * Rules for a beat put in (`addBeat`), drafts for step O2a:
 *   - a beat whose ventricles have not started to show by then gives them up to the new beat;
 *   - a beat with a P wave of its own (atrial, junctional) resets the SA node: sinus beats go on one RR after it;
 *   - a beat without one (bundle branch, ventricular muscle) leaves the SA node alone: the sinus beats keep their
 *     time, and one that fires before the new beat's T wave ends is not conducted, as the impulse that ran back
 *     into the AV node has left it refractory (the compensatory pause). An early one at a slow rate is
 *     interpolated: the next sinus beat comes after its T wave and is conducted.
 */
export class EcgRhythm {
  constructor(rules, { nodes = [], bpm = 75, historyMs = 20000, changes = [] } = {}) {
    this.rules = rules;
    this.nodes = nodes;
    this.bpm = clamp(bpm, 20, 300);
    this.historyMs = historyMs;
    this.changes = changes;
    this.beats = [];
    this.reset(0);
  }

  get rrMs() { return 60000 / this.bpm; }

  /** A beat of this timeline; the muscle is as `changes` has it now. */
  make(atMs, origin = 'sinus', rrMs = this.rrMs, ventricles = true) {
    return makeBeat(this.rules, { atMs, origin, rrMs, ventricles }, this.nodes, this.changes);
  }

  /** Starts again: a sinus beat at anchorMs, and before it the beats of `historyMs`, so a sweep can show them. */
  reset(anchorMs = 0) {
    const rr = this.rrMs;
    const count = Math.ceil(this.historyMs / rr);
    this.beats = [];
    for (let k = -count; k <= 0; k++) this.beats.push(this.make(anchorMs + k * rr));
    this.ensure(anchorMs);
    return this;
  }

  /** The index of the beat in progress at tMs (the last that started), -1 before the first. */
  indexAt(tMs) {
    let lo = 0, hi = this.beats.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.beats[mid].atMs <= tMs) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
  }

  /** Sinus beats until the last one starts well after untilMs, so the beat in progress knows its successor. */
  ensure(untilMs) {
    let last = this.beats[this.beats.length - 1];
    while (!last || last.atMs <= untilMs + 2 * this.rrMs) {
      const next = this.make(last ? last.atMs + this.rrMs : untilMs);
      this.beats.push(next);
      last = next;
    }
  }

  /** Forgets beats that ended before beforeMs. */
  prune(beforeMs) {
    const keep = this.beats.findIndex((b) => b.atMs + b.toMs >= beforeMs);
    if (keep > 0) this.beats.splice(0, keep);
  }

  /** The rate from nowMs on: the beats that have not started yet come again at the new rate. */
  setRate(bpm, nowMs) {
    this.bpm = clamp(bpm, 20, 300);
    const i = this.indexAt(nowMs);
    if (i < 0) return this.reset(nowMs);
    this.beats.length = i + 1;
    const next = Math.max(this.beats[i].atMs + this.rrMs, nowMs);
    this.beats.push(this.make(next));
    this.ensure(nowMs);
    return this;
  }

  /** The state of the muscle from nowMs on: beats that have not started yet are made again with it. */
  setChanges(changes, nowMs) {
    this.changes = changes;
    const i = this.indexAt(nowMs);
    for (let k = i + 1; k < this.beats.length; k++) {
      const b = this.beats[k];
      this.beats[k] = this.make(b.atMs, b.origin, b.rrMs, b.ventricles);
    }
    return this;
  }

  /** Makes every beat again with the state of the muscle as it is now: for a paused trace that should show it. */
  remake() {
    this.beats = this.beats.map((b) => this.make(b.atMs, b.origin, b.rrMs, b.ventricles));
    return this;
  }

  /** Puts in a beat born at `origin` at atMs (see the class comment for what it does to the others). */
  addBeat(origin, atMs) {
    if (!this.rules.origins.has(origin)) return null;
    const rr = this.rrMs;
    const i = this.indexAt(atMs);
    const lastSinus = this.beats.slice(0, i + 1).reverse().find((b) => b.origin === 'sinus');
    this.beats.length = i + 1;
    // a beat not yet in its ventricles gives them up
    for (let k = 0; k < this.beats.length; k++) {
      const b = this.beats[k];
      if (b.ventricles && b.atMs + b.ventriclesFromMs > atMs) this.beats[k] = this.make(b.atMs, b.origin, b.rrMs, false);
    }
    const beat = this.make(atMs, origin, rr);
    this.beats.push(beat);
    const p = this.rules.origins.get(origin).waves.P;
    const ownP = p === undefined || Object.values(p).some(Boolean);
    if (ownP || !lastSinus) {
      this.beats.push(this.make(atMs + rr));
    } else {
      // the SA node keeps its time; the ventricles answer it again once the new beat's T wave is over
      const refractoryEnd = atMs + beat.tEndMs;
      let t = lastSinus.atMs + rr;
      while (t <= atMs) t += rr;
      for (; t <= atMs + 3 * rr; t += rr) this.beats.push(this.make(t, 'sinus', rr, t >= refractoryEnd));
    }
    this.ensure(atMs);
    return beat;
  }

  /** The independent leads at tMs, mV. */
  independentAt(tMs) {
    const out = Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, 0]));
    // a beat that starts a little later may already show the foot of its first wave; none lasts 3 s
    for (let k = this.indexAt(tMs + REACH_AHEAD_MS); k >= 0 && this.beats[k].atMs > tMs - REACH_BACK_MS; k--) {
      const b = this.beats[k];
      for (const lead of INDEPENDENT_LEADS) out[lead] += beatValue(b, lead, tMs);
    }
    return out;
  }

  /** All twelve leads at tMs, mV. */
  valuesAt(tMs) { return leadsFrom(this.independentAt(tMs)); }

  /** One lead at tMs, mV. */
  valueAt(lead, tMs) { return this.valuesAt(tMs)[lead]; }

  /**
   * What is going on at tMs: the beat in progress, how far it is (`localMs`), how long until the next one
   * (`cycleMs`), the wave the trace is writing, and, for a beat that runs the normal path from where it is born,
   * the moment of a sinus beat the heart should show (`heartMs`, null for a beat born in the muscle). `stage` is
   * the part of the conduction system the impulse is in, 'repolarisation' or 'diastole'.
   */
  impulseAt(tMs) {
    const i = this.indexAt(tMs);
    if (i < 0) return null;
    const beat = this.beats[i];
    const next = this.beats[i + 1];
    const localMs = tMs - beat.atMs;
    const origin = this.rules.origins.get(beat.origin);
    const normalPath = origin.from !== 'QRS';
    const heartMs = normalPath ? localMs + beat.shiftMs : null;
    let stage;
    if (heartMs !== null && beat.ventricles) stage = conductionStageAt(this.nodes, heartMs, beat.timing.qrsOffMs);
    else if (heartMs !== null) stage = heartMs < (this.nodes.find((n) => n.key === 'his')?.arrivalMs ?? 170) ? conductionStageAt(this.nodes, heartMs) : null;
    else stage = localMs < beat.qrsOffMs ? 'ventricles' : null;
    if (!stage) stage = beat.ventricles && localMs < beat.tEndMs ? 'repolarisation' : 'diastole';
    return {
      beat, index: i, localMs, heartMs, stage,
      cycleMs: next ? next.atMs - beat.atMs : beat.rrMs,
      wave: waveAt(beat, localMs),
      origin,
    };
  }
}

// --------------------------------------------------------------------------- the point on the heart

/**
 * Pure: where the point on the heart is at heartMs (the moment of a sinus beat), and how bright (0..1). It runs
 * along the nodes of the conduction system (`nodes`, moved with the beating heart if the caller wants), waits at
 * the ventricular muscle until the QRS ends, fades there while the ventricles repolarise (the T wave), and waits
 * dimly at the SA node for the next beat. A proposal until the customer answers question Q4 of the plan.
 */
export function markerAt(nodes, heartMs, timing) {
  if (!nodes?.length || heartMs === null || heartMs === undefined || !timing) return null;
  const last = nodes[nodes.length - 1];
  if (heartMs < 0) return { position: [...nodes[0].anchor], key: nodes[0].key, strength: 0.3 };
  if (heartMs < last.arrivalMs) {
    const s = sampleConduction(nodes, heartMs);
    if (s) return { position: s.position, key: s.key, strength: 1 };
  }
  if (heartMs < timing.qrsOffMs) return { position: [...last.anchor], key: last.key, strength: 1 };
  if (heartMs < timing.tEndMs) {
    const f = (heartMs - timing.qrsOffMs) / Math.max(timing.tEndMs - timing.qrsOffMs, 1);
    return { position: [...last.anchor], key: 'repolarisation', strength: 1 - f };
  }
  return { position: [...nodes[0].anchor], key: 'diastole', strength: 0.3 };
}
