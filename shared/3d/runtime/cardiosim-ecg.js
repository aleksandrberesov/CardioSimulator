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
//   extraLeadsFrom(rules, ...)   pure: V7-V9 and V3R-V6R from the same eight, through the vector of the heart (step C3)
//   EcgRhythm                    the timeline: sinus beats at a rate that may change, beats born elsewhere
//   markerAt(nodes, ms, timing)  pure: where the point on the heart is and how bright
//   infarctChanges(rules, ...)   pure: the occluded zones, the slider and the flow -> the changes of the waves
//   focusCase(origin)            pure: a place that keeps firing (the Orchestra's "continuous") as a case
//   regionOfTap(hit)             pure: what was tapped on the model -> the place or the artery that answers
//
// The Orchestra mode (plan §8, step O2) adds to the timeline: the ready-made cases of heart.ecg.json (`cases`:
// patterns of beats that repeat, and waves that never stop, as in flutter and fibrillation), a beat asked for by a tap
// (`play`), and a short ischaemia of an artery's zone (`addIschaemia`). Without them the timeline is the one of E1.
//
// Pure functions only, no Three.js. Kept out of cardiosim3d.js so that the apps that copy that file alone
// (Android) keep working until they take this one too; it imports from cardiosim3d.js, never the other way.
// The C# mirror (Win/src/CardioSimulator.Core/Domain, step E2) must agree with runtime/ecg.reference.json.

import { BEAT_CLIP, beatClipPosition, buildEcgTiming, clamp, conductionStageAt, sampleConduction } from './cardiosim3d.js';

// --------------------------------------------------------------------------- leads

/** The leads the engine computes itself; the other four limb leads follow from I and II. */
export const INDEPENDENT_LEADS = ['I', 'II', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
/** The standard twelve, in the order an ECG shows them. */
export const STANDARD_LEADS = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
/** The leads on the back and on the right of the chest (step C3), in the order they are shown. */
export const EXTRA_LEADS = ['V7', 'V8', 'V9', 'V3R', 'V4R', 'V5R', 'V6R'];
/** The parts of one beat that have a size of their own in every lead. */
export const ECG_WAVES = ['P', 'Q', 'R', 'S', 'T', 'ST'];
/**
 * The Q of dead muscle: no lead has it in a normal beat. It starts with the QRS, wider than the normal q, and an
 * infarct gives it a size where the lead faces the scar (step C1), so the normal q of the other leads stays as it is.
 */
export const NECROSIS_Q = 'Qi';
/** The delta wave: the ventricles start early through an accessory pathway (WPW). No other beat has it. */
export const DELTA_WAVE = 'D';
/** The width (sigma) of the delta wave when a beat gives none, and where after the QRS onset its peak is, ms. */
const DELTA_SIGMA_MS = 13, DELTA_AT_MS = 16;
/** The waves a change of the muscle may move: those of the file, the Q of dead muscle and the delta wave. */
const CHANGE_WAVES = [...ECG_WAVES, NECROSIS_Q, DELTA_WAVE];
/** The width (sigma) of the Q of dead muscle when the rules give none, ms. */
const NECROSIS_Q_SIGMA_MS = 14;
const CHEST = INDEPENDENT_LEADS.slice(2);
const REACH_AHEAD_MS = 400;
const REACH_BACK_MS = 3000;
const FOOT = 4; // widths (sigma) before its peak at which a wave starts to show
const VENTRICULAR_WAVES = ['Q', 'R', 'S', 'T', 'ST', NECROSIS_Q, DELTA_WAVE];
/** The waves that only some beats have: they count for the reach of a beat only where it has them. */
const RARE_WAVES = [NECROSIS_Q, DELTA_WAVE];
/** How fast a wave that never stops (flutter, fibrillation) comes and goes, ms. */
const BACKGROUND_RAMP_MS = 250;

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

/**
 * The vector of the heart from the eight independent leads: the inverse Dower matrix (Edenbrandt and Pahlm, 1988),
 * without its downward row, for the extra leads lie around the chest at one height. `front` is its backward row turned.
 */
const VECTOR_OF_LEADS = {
  left: { I: 0.156, II: -0.010, V1: -0.172, V2: -0.074, V3: 0.122, V4: 0.231, V5: 0.239, V6: 0.194 },
  front: { I: -0.022, II: -0.102, V1: 0.229, V2: 0.310, V3: 0.246, V4: 0.063, V5: -0.055, V6: -0.108 },
};

/** What the independent leads give the extra ones through the vector of the heart: { V7: mV, ... }; {} without rules. */
export function extraLeadsFrom(rules, v) {
  return Object.fromEntries(Object.entries(rules.extra ?? {})
    .map(([lead, { weights }]) => [lead, INDEPENDENT_LEADS.reduce((sum, l) => sum + weights[l] * (v[l] ?? 0), 0)]));
}

/**
 * `extraLeads` of heart.ecg.json -> { V7: { weights, rest }, ... } or null without it (or without all eight leads).
 * Each lead has a place around the chest (`deg`, as in `axes.horizontal`), a size against V6 (`gain`) and a normal beat
 * of its own. What differs from the normal beat comes through the vector of the heart (`weights` over the independent
 * leads); `rest` is what its normal beat has beyond that.
 */
function readExtraLeads(raw, leads, axes) {
  if (!raw?.leads || typeof raw.leads !== 'object' || INDEPENDENT_LEADS.some((l) => !leads[l])) return null;
  const extra = {};
  for (const lead of EXTRA_LEADS) {
    const row = raw.leads[lead];
    if (num(row?.deg) === null || num(row?.gain) === null) return null;
    const a = (row.deg * Math.PI) / 180, k = axes.chestGain * row.gain;
    const weights = Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l,
      k * (VECTOR_OF_LEADS.left[l] * Math.cos(a) + VECTOR_OF_LEADS.front[l] * Math.sin(a))]));
    extra[lead] = { weights, rest: Object.fromEntries(ECG_WAVES.map((w) => [w,
      (num(row[w]) ?? 0) - INDEPENDENT_LEADS.reduce((sum, l) => sum + weights[l] * leads[l][w], 0)])) };
  }
  return extra;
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

/**
 * What lights the ventricles in a beat (`ventricles` of a place in heart.ecg.json): the whole Purkinje network, that of
 * one bundle branch, an accessory pathway beside it (WPW), or the place in the muscle where the beat is born.
 */
export const VENTRICLES_LIT = ['purkinje', 'left', 'right', 'accessory', 'here'];
/** The anatomy pins (heart.anatomy.json) where a beat starts that no tap gave a place, and the pathway of WPW. */
export const PLACE_ANCHORS = { atrial: 'right_atrium', ventricle_left: 'left_ventricle', ventricle_right: 'right_ventricle', accessory: 'lcx' };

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
  const table = (t) => (ok && t && typeof t === 'object' && !Array.isArray(t) ? Object.entries(t).map(([k, o]) => [k, o, t === data.origins]) : []);
  // The places a beat can be born first, then the beats of the ready-made cases, which may be made after a place
  for (const [key, o, place] of [...table(data?.origins), ...table(data?.beats)]) {
    if (!o || typeof o !== 'object' || !ORIGIN_STARTS.includes(o.from) || (!place && origins.has(key))) continue;
    const like = origins.get(o.like) ?? null;
    const waves = { ...like?.waves };
    for (const w of [...ECG_WAVES, DELTA_WAVE]) {
      if (o[w] === 'normal') { delete waves[w]; continue; }
      const wave = readWave(o[w], axes);
      if (wave) waves[w] = wave;
    }
    origins.set(key, {
      place,
      ventricles: VENTRICLES_LIT.includes(o.ventricles) ? o.ventricles : like?.ventricles ?? (o.from === 'QRS' ? 'here' : 'purkinje'),
      avMs: num(o.avMs) ?? 0,
      deltaSigmaMs: num(o.deltaSigmaMs),
      key,
      nameEn: text(o.name_en) ?? key, nameRu: text(o.name_ru) ?? key,
      beatEn: text(o.beat_en) ?? text(o.name_en) ?? key, beatRu: text(o.beat_ru) ?? text(o.name_ru) ?? key,
      from: o.from,
      qrsMs: num(o.qrsMs) ?? like?.qrsMs ?? null,
      pAtMs: num(o.pAtMs),
      pSigmaMs: num(o.pSigmaMs),
      waves,
    });
  }
  if (!origins.has('sinus')) {
    origins.set('sinus', { place: true, ventricles: 'purkinje', avMs: 0, deltaSigmaMs: null, key: 'sinus', nameEn: 'SA node', nameRu: 'СА-узел', beatEn: 'Sinus beat', beatRu: 'Синусовый комплекс',
      from: 'sa', qrsMs: null, pAtMs: null, pSigmaMs: null, waves: {} });
  }
  const extra = ok ? readExtraLeads(data.extraLeads, leads, axes) : null;
  return {
    status: ok ? text(data.status) ?? 'draft' : 'missing', axes, leads, available, origins, extra,
    infarct: ok ? readInfarct(data.infarct, extra) : null,
    ischaemia: ok ? readIschaemia(data.ischaemia) : null,
    cases: ok ? readCases(data.cases, origins, axes) : new Map(),
    caseGroups: ok && Array.isArray(data.caseGroups)
      ? data.caseGroups.filter((g) => text(g?.key)).map((g) => ({ key: g.key, nameEn: text(g.name_en) ?? g.key, nameRu: text(g.name_ru) ?? g.key })) : [],
    sounds: ok && data.sounds && typeof data.sounds === 'object' ? data.sounds : null,
  };
}

/** `ischaemia` of heart.ecg.json: what a tap on a coronary artery does to ST and T, and for how long; or null. */
function readIschaemia(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    ST: num(raw.ST) ?? 0, T: num(raw.T) ?? 0,
    riseMs: Math.max(num(raw.riseMs) ?? 2000, 1), holdMs: Math.max(num(raw.holdMs) ?? 4000, 0), fallMs: Math.max(num(raw.fallMs) ?? 4000, 1),
  };
}

/** What the atria or the ventricles do in a case when they do not contract in beats. */
export const QUIVER_KINDS = ['flutter', 'fibrillation'];

/**
 * `cases` of heart.ecg.json -> a Map, in the order of the file, of
 *   { key, group, nameEn, nameRu, aboutEn, aboutRu, bpm, rate: [min, max] | null, snapMs, patterns, background,
 *     atria, ventricles, changes, wall: { left, right }, cut, taps, waveName }
 * A pattern is { bpm | null, offset, beats: [{ beat, rr, avMs, ventricles }] }: the beats repeat, each `rr` of the
 * basic interval after the one before. `background` is a list of waves that never stop, { hz, phase, harmonics,
 * amp: { lead: mV } }. A case without beats that can be read and without a background is left out.
 */
function readCases(raw, origins, axes) {
  const out = new Map();
  for (const c of Array.isArray(raw) ? raw : []) {
    const key = text(c?.key);
    if (!key || out.has(key)) continue;
    const patterns = [];
    for (const p of Array.isArray(c.patterns) ? c.patterns : []) {
      const beats = (Array.isArray(p?.beats) ? p.beats : [])
        .filter((b) => origins.has(b?.beat) && (b.rr === undefined || num(b.rr) > 0))
        .map((b) => ({ beat: b.beat, rr: num(b.rr) ?? 1, avMs: num(b.avMs) ?? 0, ventricles: b.ventricles !== false }));
      if (beats.length) patterns.push({ bpm: num(p.bpm), offset: num(p.offset) ?? 0, beats });
    }
    const background = [];
    for (const b of Array.isArray(c.background) ? c.background : []) {
      const amp = readWave(b?.wave, axes);
      if (amp && num(b.hz) > 0) {
        background.push({ hz: b.hz, phase: num(b.phase) ?? 0, harmonics: Array.isArray(b.harmonics) && b.harmonics.every((h) => num(h) !== null) ? b.harmonics : [1], amp });
      }
    }
    if (!patterns.length && !background.length) continue;
    out.set(key, {
      key, group: text(c.group) ?? '',
      nameEn: text(c.name_en) ?? key, nameRu: text(c.name_ru) ?? key,
      aboutEn: text(c.about_en) ?? '', aboutRu: text(c.about_ru) ?? '',
      bpm: num(c.bpm) ?? 75,
      rate: Array.isArray(c.rate) && c.rate.length === 2 && c.rate.every((r) => num(r) !== null) ? [...c.rate] : null,
      snapMs: num(c.snapMs) > 0 ? c.snapMs : null,
      patterns, background,
      atria: QUIVER_KINDS.includes(c.atria) ? c.atria : null,
      ventricles: QUIVER_KINDS.includes(c.ventricles) ? c.ventricles : null,
      changes: Array.isArray(c.changes) ? c.changes : [],
      wall: { left: clamp(num(c.wall?.left) ?? 0, 0, 1), right: clamp(num(c.wall?.right) ?? 0, 0, 1) },
      cut: c.cut === true,
      taps: c.taps === true,
      waveName: text(c.waveName),
    });
  }
  return out;
}

/** The Orchestra's "continuous": the place `origin` keeps firing at the rate that is set, as a case. */
export function focusCase(origin, place = null) {
  return {
    key: `focus:${origin}`, group: '', nameEn: '', nameRu: '', aboutEn: '', aboutRu: '', bpm: null, rate: null, snapMs: null,
    patterns: [{ bpm: null, offset: 0, beats: [{ beat: origin, rr: 1, avMs: 0, ventricles: true }] }], place,
    background: [], atria: null, ventricles: null, changes: [], wall: { left: 0, right: 0 }, cut: false, taps: true, waveName: null,
  };
}

/**
 * `infarct` of heart.ecg.json -> { stages, partial, branchShare, zones: Map<zone code, { st: { lead: mV }, own }> }, or
 * null without one. Stages and the points of `partial` are sorted by `at` and need at least two to be kept. A zone may
 * give an extra lead a shift itself: `own` is how much that is beyond what the vector of the heart brings there.
 */
function readInfarct(raw, extra) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const points = (list, waves) => (Array.isArray(list) ? list : [])
    .filter((s) => s && num(s.at) !== null && s.at >= 0 && s.at <= 1)
    .map((s) => ({
      at: s.at,
      key: text(s.key), nameEn: text(s.name_en), nameRu: text(s.name_ru),
      factors: Object.fromEntries(INFARCT_WAVES.map((w) => [w, waves.includes(w) ? num(s[w]) ?? 0 : 0])),
    }))
    .sort((a, b) => a.at - b.at);
  const stages = points(raw.stages, INFARCT_WAVES);
  if (stages.length < 2) return null;
  const partial = points(raw.partial, ['ST', 'T']);
  const zones = new Map();
  for (const [code, z] of Object.entries(raw.zones && typeof raw.zones === 'object' ? raw.zones : {})) {
    const st = {};
    for (const lead of INDEPENDENT_LEADS) if (num(z?.st?.[lead]) !== null) st[lead] = z.st[lead];
    if (!Object.keys(st).length) continue;
    const seen = extraLeadsFrom({ extra }, st), own = {};
    for (const lead of Object.keys(seen)) if (num(z.st[lead]) !== null) own[lead] = z.st[lead] - seen[lead];
    zones.set(code, { st, own });
  }
  const qSigmaMs = num(raw.qSigmaMs) > 0 ? raw.qSigmaMs : NECROSIS_Q_SIGMA_MS;
  return { stages, partial: partial.length >= 2 ? partial : null, branchShare: num(raw.branchShare) ?? 0.5, qSigmaMs, zones };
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
 *   event: { atMs, origin = 'sinus', rrMs, ventricles = true, avMs = 0 }; `avMs` is how much longer than normal
 *     the impulse takes from the AV node to the ventricles (a block), or, below 0, how much sooner they start (WPW)
 *   changes: what the state of the muscle does to the waves, applied in order (infarct, hypertrophy: steps C1,
 *     O1), each { scale: { wave: { lead: factor } }, add: { wave: vector | { lead: mV } }, extra: { wave: { lead: mV } } };
 *     the wave may also be NECROSIS_Q, the Q of dead muscle. `extra` is for the extra leads, beyond what they get from
 *     the others through the vector of the heart.
 * The result holds the times of its waves in ms after atMs (`waves`, `st`, `qrsOnMs`, `qrsOffMs`, `tEndMs`),
 * their sizes in every independent lead (`amp`) and what the extra leads have beyond them (`extra`), the timing on the scale of a sinus beat (`timing`, for the
 * heart: `shiftMs` is where on that scale this beat starts) and how far it reaches (`fromMs`, `toMs`).
 * With `ventricles` false the beat is a P wave that did not reach the ventricles.
 */
export function makeBeat(rules, event, nodes = [], changes = []) {
  const origin = rules.origins.get(event.origin) ?? rules.origins.get('sinus');
  const rrMs = clamp(event.rrMs ?? 800, 200, 3000);
  const timing = beatTiming(rrMs, nodes, { qrsMs: origin.qrsMs });
  const shiftMs = startOf(origin.from, timing, nodes);
  // The way on from the AV node: longer in a block, shorter past it; the heart is shown on the same way (heartTime)
  const arrival = (key, ms) => nodes.find((n) => n.key === key)?.arrivalMs ?? ms;
  const avAt = arrival('av', 100), hisAt = arrival('his', 170);
  const avMs = Math.max((event.avMs ?? 0) + (origin.avMs ?? 0), avAt + 5 - hisAt);
  const at = (mu) => mu - shiftMs + avMs;

  const waves = {
    P: origin.pAtMs !== null ? { mu: origin.pAtMs, sigma: origin.pSigmaMs ?? timing.pSigma } : { mu: timing.pMu - shiftMs, sigma: timing.pSigma },
    Q: { mu: at(timing.qMu), sigma: timing.qSigma },
    R: { mu: at(timing.rMu), sigma: timing.rSigma },
    S: { mu: at(timing.sMu), sigma: timing.sSigma },
    T: { mu: at(timing.tMu), sigma: timing.tSigma },
  };
  // The Q of dead muscle starts where the normal q starts (two widths before its peak), and is wider
  const qiSigma = rules.infarct?.qSigmaMs ?? NECROSIS_Q_SIGMA_MS;
  waves[NECROSIS_Q] = { mu: waves.Q.mu - 2 * waves.Q.sigma + 2 * qiSigma, sigma: qiSigma };
  const dSigma = origin.deltaSigmaMs ?? DELTA_SIGMA_MS;
  waves[DELTA_WAVE] = { mu: at(timing.qrsOnMs) + DELTA_AT_MS, sigma: dSigma };
  const st = { up0: waves.S.mu, up1: at(timing.qrsOffMs), down0: waves.T.mu, down1: at(timing.tEndMs) };

  const amp = {};
  for (const lead of Object.keys(rules.leads)) {
    amp[lead] = {};
    for (const w of ECG_WAVES) amp[lead][w] = origin.waves[w]?.[lead] ?? rules.leads[lead][w];
    amp[lead][NECROSIS_Q] = 0;
    amp[lead][DELTA_WAVE] = origin.waves[DELTA_WAVE]?.[lead] ?? 0;
  }
  // A wave the place gives itself is no longer the normal one: the extra leads then see it through the vector alone
  const extra = {};
  for (const [lead, { rest }] of Object.entries(rules.extra ?? {})) {
    extra[lead] = Object.fromEntries(CHANGE_WAVES.map((w) => [w, origin.waves[w] ? 0 : rest[w] ?? 0]));
  }
  for (const change of changes) {
    applyChange(amp, change, rules.axes);
    for (const [w, perLead] of Object.entries(change?.extra ?? {})) {
      if (!CHANGE_WAVES.includes(w)) continue;
      for (const [lead, v] of Object.entries(perLead ?? {})) if (extra[lead] && num(v) !== null) extra[lead][w] += v;
    }
  }
  const ventricles = event.ventricles !== false;
  if (!ventricles) for (const a of [...Object.values(amp), ...Object.values(extra)]) for (const w of VENTRICULAR_WAVES) a[w] = 0;

  const shown = Object.keys(waves).filter((w) => !RARE_WAVES.includes(w) || Object.values(amp).some((a) => a[w]));
  const reach = shown.map((w) => [waves[w].mu - 6 * waves[w].sigma, waves[w].mu + 6 * waves[w].sigma]);
  return {
    atMs: event.atMs,
    origin: origin.key,
    rrMs,
    ventricles,
    timing,
    shiftMs,
    avMs,
    eventAvMs: event.avMs ?? 0,
    avAt, hisAt,
    // Where on the beat's own clock a sinus beat with the same P wave, and one with the same QRS, would have started:
    // what the atria and the ventricles of the heart are shown by (null without a P wave)
    atriaFromMs: origin.waves.P && !Object.values(origin.waves.P).some(Boolean) ? null : waves.P.mu - timing.pMu,
    ventriclesShiftMs: avMs - shiftMs,
    waves,
    st,
    amp,
    extra,
    qrsOnMs: at(timing.qrsOnMs),
    qrsOffMs: at(timing.qrsOffMs),
    tEndMs: at(timing.tEndMs),
    // When the ventricular part starts to show on the trace: up to here the beat can still give it up
    ventriclesFromMs: Math.min(...['Q', 'R', 'S', 'T', ...(shown.includes(DELTA_WAVE) ? [DELTA_WAVE] : [])].map((w) => waves[w].mu - 5 * waves[w].sigma), st.up0),
    fromMs: Math.min(...reach.map((r) => r[0])),
    toMs: Math.max(...reach.map((r) => r[1]), st.down1),
  };
}

/**
 * Pure: the moment of a sinus beat the heart shows at localMs of a beat: as far as the AV node in its own time, from
 * there to the bundle of His as long as this beat takes, and on from there. Without a change of the way (`avMs` 0) it
 * is localMs + shiftMs.
 */
export function heartTime(beat, localMs) {
  const u = localMs + beat.shiftMs;
  if (!beat.avMs || u <= beat.avAt) return u;
  const his = beat.hisAt + beat.avMs;
  return u < his ? beat.avAt + ((u - beat.avAt) * (beat.hisAt - beat.avAt)) / (his - beat.avAt) : u - beat.avMs;
}

/** Changes the sizes of a beat's waves in place: first the factors, then the additions. */
export function applyChange(amp, change, axes = DEFAULT_ECG_AXES) {
  for (const [w, perLead] of Object.entries(change?.scale ?? {})) {
    if (!CHANGE_WAVES.includes(w)) continue;
    for (const [lead, f] of Object.entries(perLead ?? {})) if (amp[lead] && num(f) !== null) amp[lead][w] *= f;
  }
  for (const [w, value] of Object.entries(change?.add ?? {})) {
    if (!CHANGE_WAVES.includes(w)) continue;
    const add = readWave(value, axes);
    if (!add) continue;
    for (const lead of Object.keys(amp)) amp[lead][w] += add[lead] ?? 0;
  }
  return amp;
}

// --------------------------------------------------------------------------- the infarct (step C1, draft)

/** The waves an infarct moves, as heart.ecg.json `infarct` names its factors (`Q`: the Q of dead muscle). */
const INFARCT_WAVES = ['ST', 'T', 'Q', 'R'];

/** The factors of a list of slider points at `progress`, linear between two points. */
function factorsAt(points, progress) {
  const p = clamp(progress, 0, 1);
  let i = points.findIndex((s) => s.at >= p);
  if (i < 0) return points[points.length - 1].factors;
  if (i === 0) return points[0].factors;
  const a = points[i - 1], b = points[i];
  const u = b.at > a.at ? (p - a.at) / (b.at - a.at) : 1;
  return Object.fromEntries(INFARCT_WAVES.map((w) => [w, a.factors[w] + (b.factors[w] - a.factors[w]) * u]));
}

/**
 * Pure: the stage of the infarct the development slider is at -> { key, nameEn, nameRu, at }: the first stage at or
 * after it, so "to 25 %" is the first minutes (plan §7.2). Null without an infarct in the rules.
 */
export function infarctStage(rules, progress) {
  const stages = rules.infarct?.stages;
  if (!stages) return null;
  const p = clamp(progress, 0, 1);
  const s = stages.find((x) => x.at >= p) ?? stages[stages.length - 1];
  return { key: s.key, nameEn: s.nameEn, nameRu: s.nameRu, at: s.at };
}

/**
 * Pure: the zones an occlusion shows (occlusionEffect().zones: { code, parent }) -> the ST shift of the acute stage
 * in every independent lead, mV: the sum of the zones. A branch area whose parent zone is in the list adds nothing;
 * alone it gives its parent's shift times branchShare, unless the file gives it one of its own.
 */
export function infarctInjury(rules, zones) {
  const out = Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, 0]));
  const inf = rules.infarct;
  if (!inf || !Array.isArray(zones)) return out;
  const codes = new Set(zones.map((z) => z?.code));
  for (const z of zones) {
    if (!z?.code) continue;
    let st = inf.zones.get(z.code)?.st, share = 1;
    if (!st && z.parent) {
      if (codes.has(z.parent)) continue;
      st = inf.zones.get(z.parent)?.st;
      share = inf.branchShare;
    }
    if (!st) continue;
    for (const [lead, v] of Object.entries(st)) out[lead] += v * share;
  }
  return out;
}

/** Pure: what those zones give the extra leads themselves, beyond the vector of the heart -> { V4R: mV, ... }. */
export function infarctExtra(rules, zones) {
  const out = {};
  const inf = rules.infarct;
  if (!inf || !Array.isArray(zones)) return out;
  const codes = new Set(zones.map((z) => z?.code));
  for (const z of zones) {
    if (!z?.code) continue;
    const own = inf.zones.get(z.code)?.own;
    const from = own ?? (z.parent && !codes.has(z.parent) ? inf.zones.get(z.parent)?.own : null);
    for (const [lead, v] of Object.entries(from ?? {})) out[lead] = (out[lead] ?? 0) + v * (own ? 1 : inf.branchShare);
  }
  return out;
}

/**
 * Pure: what an occluded artery does to the waves -> the changes for makeBeat / EcgRhythm.setChanges ([] for none).
 *   zones: occlusionEffect().zones; progress: the development slider, 0..1; timi: the flow grade 0-3.
 * Every wave moves in proportion to the ST shift of each lead (infarctInjury) by the factors of the stage, so the
 * leads that look at the zone from the other side show the mirror image, and III, aVR, aVL and aVF, computed from
 * I and II, agree with them. TIMI 0 and 1 give the stages, TIMI 2 the factors of `partial` (ST and T only), TIMI 3
 * nothing. The factors run linearly along the slider, so the trace follows it without a jump. The Q is that of dead
 * muscle (NECROSIS_Q), wide from the start of the QRS, so the normal q of the leads away from the zone is left alone.
 */
export function infarctChanges(rules, zones, progress, timi = 0) {
  const inf = rules.infarct;
  const grade = [0, 1, 2, 3].includes(timi) ? timi : 0;
  if (!inf || grade === 3 || !(progress > 0)) return [];
  const points = grade === 2 ? inf.partial : inf.stages;
  if (!points) return [];
  const f = factorsAt(points, progress);
  const w = infarctInjury(rules, zones);
  const leads = INDEPENDENT_LEADS.filter((l) => w[l] !== 0);
  if (!leads.length) return [];
  const own = infarctExtra(rules, zones);
  const add = {}, extra = {};
  for (const [wave, k] of [['ST', f.ST], ['T', f.T], [NECROSIS_Q, -f.Q], ['R', -f.R]]) {
    if (!k) continue;
    add[wave] = Object.fromEntries(leads.map((l) => [l, k * w[l]]));
    if (Object.keys(own).length) extra[wave] = Object.fromEntries(Object.entries(own).map(([l, v]) => [l, k * v]));
  }
  if (!Object.keys(add).length) return [];
  return [Object.keys(extra).length ? { add, extra } : { add }];
}

/**
 * One independent lead of one beat at tMs of the timeline, mV; 0 for a lead the rules do not give. For an extra lead it
 * is what the beat gives there beyond the vector of the heart (EcgRhythm.extraAt adds the two).
 */
export function beatValue(beat, lead, tMs) {
  const u = tMs - beat.atMs;
  const a = beat.amp[lead] ?? beat.extra?.[lead];
  if (!a || u < beat.fromMs || u > beat.toMs) return 0;
  let v = 0;
  for (const w of ['P', 'Q', NECROSIS_Q, DELTA_WAVE, 'R', 'S', 'T']) {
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

// --------------------------------------------------------------------------- the Orchestra: regions

/**
 * Pure: what a tap on the model means -> { kind: 'place', origin } for a place that starts an impulse,
 * { kind: 'artery', code } for a coronary artery, { kind: 'vessel' } for a great vessel, which does neither, or null.
 *   hit: { artery: 'LAD' } | { node: 'sa' } | { mesh: 'cond_bundle_left' } | { zone: 'LATERAL' } | { atrium: bool }
 */
export function regionOfTap(hit) {
  if (!hit) return null;
  if (hit.artery) return { kind: 'artery', code: hit.artery };
  const place = (origin) => ({ kind: 'place', origin });
  if (hit.node) {
    const origin = { sa: 'sinus', atria: 'atrial', av: 'junctional', his: 'junctional' }[hit.node];
    return origin ? place(origin) : null;
  }
  if (hit.mesh) {
    const m = String(hit.mesh).toLowerCase();
    if (/cond_sa/.test(m)) return place('sinus');
    if (/cond_(internodal|bachmann)/.test(m)) return place('atrial');
    if (/cond_(av|his)/.test(m)) return place('junctional');
    if (/cond_(bundle|purkinje)_left/.test(m)) return place('bundle_left');
    if (/cond_(bundle|purkinje)_right/.test(m)) return place('bundle_right');
    return null;
  }
  if (hit.zone) return place(hit.zone === 'RIGHT_VENTRICLE' ? 'ventricle_right' : 'ventricle_left');
  if (hit.atrium !== undefined) return hit.atrium ? place('atrial') : { kind: 'vessel' };
  return null;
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
    this.case = null;         // the ready-made case that plays, null for sinus rhythm
    this.cursors = [];        // per pattern of the case: the step that comes next and when
    this.backgrounds = [];    // the waves that never stop: { fromMs, toMs, waves, waveName }
    this.ischaemias = [];     // the arteries that were tapped: { atMs, injury }
    this.refractoryMs = -Infinity; // beats of the case that come before it do not reach the ventricles
    this.reset(0);
  }

  get rrMs() { return 60000 / this.bpm; }

  /**
   * A beat of this timeline; the muscle is as `changes`, the case and an ischaemia have it at its moment. `own` is
   * what a beat of a case brings: { avMs, pattern, step, changes, kase }.
   */
  make(atMs, origin = 'sinus', rrMs = this.rrMs, ventricles = true, own = null) {
    const own1 = own ?? { changes: this.case?.changes };
    const changes = [...this.changes, ...(own1.changes ?? []), ...this.ischaemiaAt(atMs)];
    const beat = makeBeat(this.rules, { atMs, origin, rrMs, ventricles, avMs: own1.avMs ?? 0 }, this.nodes, changes);
    beat.own = own1;
    return beat;
  }

  /** The same beat with the muscle as it is now, and with `ventricles` taken from it if asked. */
  again(b, ventricles = b.ventricles) { return this.make(b.atMs, b.origin, b.rrMs, ventricles, b.own); }

  /** Starts again: a sinus beat at anchorMs, and before it the beats of `historyMs`, so a sweep can show them. */
  reset(anchorMs = 0) {
    this.ischaemias = [];
    this.backgrounds = [];
    this.refractoryMs = -Infinity;
    if (this.case) return this._resetCase(anchorMs);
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
    if (this.case) return void this._fill(untilMs + 2 * this.rrMs);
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
    if (i < 0 && !this.case) return this.reset(nowMs);
    this.beats.length = i + 1;
    if (this.case) {
      this._rewind(nowMs);
      this.ensure(nowMs);
      return this;
    }
    const next = Math.max(this.beats[i].atMs + this.rrMs, nowMs);
    this.beats.push(this.make(next));
    this.ensure(nowMs);
    return this;
  }

  /** The state of the muscle from nowMs on: beats that have not started yet are made again with it. */
  setChanges(changes, nowMs) {
    this.changes = changes;
    return this._remakeFrom(nowMs);
  }

  /** Makes the beats that have not started yet again. */
  _remakeFrom(nowMs) {
    for (let k = this.indexAt(nowMs) + 1; k < this.beats.length; k++) this.beats[k] = this.again(this.beats[k]);
    return this;
  }

  /** Makes every beat again with the state of the muscle as it is now: for a paused trace that should show it. */
  remake() {
    this.beats = this.beats.map((b) => this.again(b));
    return this;
  }

  // ---- the ready-made cases (plan §8, step O2)

  /** The interval the steps of a pattern are counted in. */
  _patternRr(pattern) {
    const rr = pattern.bpm ? 60000 / pattern.bpm : this.rrMs;
    const snap = this.case?.snapMs;
    return snap ? Math.max(Math.round(rr / snap), 1) * snap : rr;
  }

  /**
   * Plays a case (one of `rules.cases`, or focusCase()) from nowMs on, or sinus rhythm again with null: the beat in
   * progress ends as it began, the case's own beats follow. The rate is the caller's to set (`case.bpm`).
   */
  setCase(kase, nowMs) {
    this.case = kase ?? null;
    this.refractoryMs = -Infinity;
    this.ischaemias = []; // the next beats are those of a heart with its blood
    const i = this.indexAt(nowMs);
    const last = this.beats[i];
    this.beats.length = i + 1;
    for (const b of this.backgrounds) if (b.toMs > nowMs) b.toMs = nowMs;
    const wait = last ? (this.case ? this._patternRr(this.case.patterns[0] ?? { bpm: null }) : this.rrMs) : 0;
    const first = Math.max((last?.atMs ?? nowMs) + wait, nowMs);
    if (this.case) {
      if (this.case.background.length) this.backgrounds.push({ fromMs: nowMs, toMs: Infinity, waves: this.case.background, waveName: this.case.waveName });
      this.cursors = this.case.patterns.map((p) => ({ step: 0, nextMs: first + p.offset * this._patternRr(p) }));
    } else {
      this.beats.push(this.make(first));
    }
    this.ensure(nowMs);
    return this;
  }

  /** The case from `historyMs` before anchorMs on, with the start of its first pattern at anchorMs. */
  _resetCase(anchorMs) {
    this.beats = [];
    const from = anchorMs - this.historyMs;
    if (this.case.background.length) {
      this.backgrounds.push({ fromMs: from - 2 * BACKGROUND_RAMP_MS, toMs: Infinity, waves: this.case.background, waveName: this.case.waveName });
    }
    this.cursors = this.case.patterns.map((p) => {
      const rr = this._patternRr(p);
      const length = p.beats.reduce((sum, b) => sum + b.rr, 0) * rr;
      return { step: 0, nextMs: anchorMs + p.offset * rr - Math.ceil(this.historyMs / length) * length };
    });
    this.ensure(anchorMs);
    return this;
  }

  /** The beats of the case, in the order they come, until every pattern has one after untilMs. */
  _fill(untilMs) {
    const { patterns } = this.case;
    for (;;) {
      let k = -1;
      for (let j = 0; j < patterns.length; j++) if (k < 0 || this.cursors[j].nextMs < this.cursors[k].nextMs) k = j;
      if (k < 0 || this.cursors[k].nextMs > untilMs) return;
      const pattern = patterns[k], cursor = this.cursors[k];
      const step = pattern.beats[cursor.step % pattern.beats.length];
      const rr = this._patternRr(pattern);
      const at = cursor.nextMs;
      this.beats.push(this.make(at, step.beat, rr, step.ventricles && at >= this.refractoryMs,
        { avMs: step.avMs, pattern: k, step: cursor.step, changes: this.case.changes, kase: this.case, place: this.case.place ?? null }));
      cursor.step += 1;
      cursor.nextMs = at + step.rr * rr;
    }
  }

  /** Sets the cursors after the beats that are left, at the rate that is set now, none before nowMs. */
  _rewind(nowMs) {
    this.cursors = this.case.patterns.map((p, k) => {
      const rr = this._patternRr(p);
      for (let j = this.beats.length - 1; j >= 0; j--) {
        const { own, atMs } = this.beats[j];
        if (own?.pattern !== k || own.kase !== this.case) continue;
        return { step: own.step + 1, nextMs: Math.max(atMs + p.beats[own.step % p.beats.length].rr * rr, nowMs) };
      }
      return { step: 0, nextMs: Math.max((this.beats[this.beats.length - 1]?.atMs ?? nowMs) + rr, nowMs) };
    });
  }

  // ---- a tap (plan §8.1)

  /**
   * Why a beat born at `origin` cannot be put in now, or null: 'atria' while they flutter or fibrillate (a place that
   * needs them has no turn), 'ventricles' in a case in which they do not follow the beats, 'case' in one whose beats
   * already have more than one source.
   */
  tapRefusal(origin) {
    const c = this.case;
    if (!c) return null;
    if (c.ventricles) return 'ventricles';
    if (c.atria && (origin === 'sinus' || origin === 'atrial')) return 'atria';
    return c.taps ? null : 'case';
  }

  /**
   * A beat asked for by a tap at nowMs: born at once, or, while the muscle is still refractory after the beat before,
   * as soon as it answers again (its QRS not before the T wave has passed its peak). `place` [x, y, z] is where the heart
   * was tapped: the wave starts there. -> the beat, or null (tapRefusal).
   */
  play(origin, nowMs, place = null) {
    if (!this.rules.origins.has(origin) || this.tapRefusal(origin)) return null;
    let ready = -Infinity;
    for (let k = this.indexAt(nowMs); k >= 0 && this.beats[k].atMs > nowMs - REACH_BACK_MS; k--) {
      const b = this.beats[k];
      if (!b.ventricles || b.atMs + b.ventriclesFromMs > nowMs) continue;
      ready = b.atMs + b.waves.T.mu + b.waves.T.sigma;
      break;
    }
    const probe = this.make(nowMs, origin);
    const beat = this.addBeat(origin, Math.max(nowMs, ready - probe.qrsOnMs));
    if (beat && place) beat.own = { ...beat.own, place: [...place] };
    return beat;
  }

  // ---- a short ischaemia (plan §8.2, Q8)

  /** The zones of an artery that was tapped lose their blood for a while: the beats from nowMs on show it. */
  addIschaemia(zones, nowMs) {
    if (!this.rules.ischaemia) return false;
    const injury = infarctInjury(this.rules, zones);
    if (!Object.values(injury).some(Boolean)) return false;
    this.ischaemias = this.ischaemias.filter((x) => this.ischaemiaLevel(x, nowMs) > 0 || x.atMs >= nowMs);
    this.ischaemias.push({ atMs: nowMs, injury, own: infarctExtra(this.rules, zones) });
    this._remakeFrom(nowMs);
    return true;
  }

  /** How far an ischaemia has come at tMs, 0..1. */
  ischaemiaLevel(x, tMs) {
    const r = this.rules.ischaemia, u = tMs - x.atMs;
    return smooth(u, 0, r.riseMs) * (1 - smooth(u, r.riseMs + r.holdMs, r.riseMs + r.holdMs + r.fallMs));
  }

  /** The changes of ST and T of the ischaemias at tMs. */
  ischaemiaAt(tMs) {
    const out = [];
    for (const x of this.ischaemias ?? []) {
      const level = this.ischaemiaLevel(x, tMs);
      if (level <= 0) continue;
      const per = (k, of) => Object.fromEntries(Object.entries(of).map(([l, v]) => [l, k * level * v]));
      const { ST, T } = this.rules.ischaemia;
      out.push({ add: { ST: per(ST, x.injury), T: per(T, x.injury) }, extra: { ST: per(ST, x.own), T: per(T, x.own) } });
    }
    return out;
  }

  /** Puts in a beat born at `origin` at atMs (see the class comment for what it does to the others). */
  addBeat(origin, atMs) {
    if (!this.rules.origins.has(origin)) return null;
    if (this.case) return this._addToCase(origin, atMs);
    const rr = this.rrMs;
    const i = this.indexAt(atMs);
    const lastSinus = this.beats.slice(0, i + 1).reverse().find((b) => b.origin === 'sinus');
    this.beats.length = i + 1;
    // a beat not yet in its ventricles gives them up
    for (let k = 0; k < this.beats.length; k++) {
      const b = this.beats[k];
      if (b.ventricles && b.atMs + b.ventriclesFromMs > atMs) this.beats[k] = this.again(b, false);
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

  /** addBeat() while a case plays, by the same rules: its patterns stand in for the SA node. */
  _addToCase(origin, atMs) {
    if (this.tapRefusal(origin)) return null;
    this.beats.length = this.indexAt(atMs) + 1;
    this._rewind(atMs);
    for (let k = 0; k < this.beats.length; k++) {
      const b = this.beats[k];
      if (b.ventricles && b.atMs + b.ventriclesFromMs > atMs) this.beats[k] = this.again(b, false);
    }
    const rr = this._patternRr(this.case.patterns[0]);
    const beat = this.make(atMs, origin, rr, true, { changes: this.case.changes });
    this.beats.push(beat);
    if (beat.atriaFromMs !== null && !this.case.atria) {
      for (const c of this.cursors) c.nextMs = atMs + rr;
    } else {
      this.refractoryMs = atMs + beat.tEndMs;
      for (const [k, c] of this.cursors.entries()) {
        const { beats } = this.case.patterns[k];
        for (; c.nextMs <= atMs; c.step++) c.nextMs += beats[c.step % beats.length].rr * rr;
      }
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
    for (const g of this.backgrounds) {
      const level = backgroundLevel(g, tMs);
      if (level <= 0) continue;
      for (const w of g.waves) {
        const v = level * backgroundWave(w, tMs);
        for (const lead of INDEPENDENT_LEADS) out[lead] += v * w.amp[lead];
      }
    }
    return out;
  }

  /** All twelve leads at tMs, mV. */
  valuesAt(tMs) { return leadsFrom(this.independentAt(tMs)); }

  /** The leads of the back and of the right chest at tMs, mV; {} when the rules have none. */
  extraAt(tMs) {
    const out = extraLeadsFrom(this.rules, this.independentAt(tMs));
    for (let k = this.indexAt(tMs + REACH_AHEAD_MS); k >= 0 && this.beats[k].atMs > tMs - REACH_BACK_MS; k--) {
      for (const lead of Object.keys(out)) out[lead] += beatValue(this.beats[k], lead, tMs);
    }
    return out;
  }

  /** One lead at tMs, mV. */
  valueAt(lead, tMs) { return (EXTRA_LEADS.includes(lead) ? this.extraAt(tMs) : this.valuesAt(tMs))[lead]; }

  /**
   * What is going on at tMs: the beat in progress, how far it is (`localMs`), how long until the next one
   * (`cycleMs`), the wave the trace is writing, and, for a beat that runs the normal path from where it is born,
   * the moment of a sinus beat the heart should show (`heartMs`, null for a beat born in the muscle). `stage` is
   * the part of the conduction system the impulse is in, 'repolarisation' or 'diastole'.
   */
  impulseAt(tMs) {
    const i = this.indexAt(tMs);
    const beat = this.beats[i];
    const waves = this.backgrounds.find((g) => tMs >= g.fromMs && tMs < g.toMs) ?? null;
    // Nothing but the waves of a fibrillation: no beat, or the last one before it is over
    if (this.case && !this.case.patterns.length && waves && (!beat || tMs - beat.atMs > beat.tEndMs)) {
      return { beat: null, index: i, localMs: tMs - waves.fromMs, heartMs: null, stage: 'fibrillation', cycleMs: this.rrMs,
        wave: waves.waveName ?? 'f', origin: null };
    }
    if (i < 0) return null;
    const next = this.beats[i + 1];
    const localMs = tMs - beat.atMs;
    const origin = this.rules.origins.get(beat.origin);
    const normalPath = origin.from !== 'QRS';
    const heartMs = normalPath ? heartTime(beat, localMs) : null;
    let stage;
    if (heartMs !== null && beat.ventricles) stage = conductionStageAt(this.nodes, heartMs, beat.timing.qrsOffMs);
    else if (heartMs !== null) stage = heartMs < (this.nodes.find((n) => n.key === 'his')?.arrivalMs ?? 170) ? conductionStageAt(this.nodes, heartMs) : null;
    else stage = localMs < beat.qrsOffMs ? 'ventricles' : null;
    if (!stage) stage = beat.ventricles && localMs < beat.tEndMs ? 'repolarisation' : 'diastole';
    let wave = waveAt(beat, localMs);
    if (wave === 'TP' && waves?.waveName) wave = waves.waveName;
    return {
      beat, index: i, localMs, heartMs, stage,
      cycleMs: next ? next.atMs - beat.atMs : beat.rrMs,
      wave,
      origin,
    };
  }

  /**
   * What the atria and the ventricles are doing at tMs, each by itself, for the shape of the heart: a list for each
   * of the beats that move them, { ms, cycleMs, localMs, beat }, `ms` the moment of a sinus beat and `cycleMs` how long
   * that beat is (clipMoment() says where in the clip that is), and how they quiver (`atriaQuiver`, `ventriclesQuiver`: null, or
   * 0..1 of a contraction). In sinus rhythm both lists show the same moment.
   */
  heartAt(tMs) {
    const atria = [], ventricles = [];
    for (let k = this.indexAt(tMs); k >= 0 && this.beats[k].atMs > tMs - REACH_BACK_MS && (atria.length < 2 || ventricles.length < 2); k--) {
      const b = this.beats[k];
      const local = tMs - b.atMs;
      if (b.atriaFromMs !== null && atria.length < 2) atria.push({ ms: local - b.atriaFromMs, cycleMs: b.rrMs, localMs: local, beat: b });
      if (b.ventricles && ventricles.length < 2) ventricles.push({ ms: local - b.ventriclesShiftMs, cycleMs: b.rrMs, localMs: local, beat: b });
    }
    const on = this.case && this.backgrounds.some((g) => tMs >= g.fromMs && tMs < g.toMs);
    return {
      atria, ventricles,
      atriaQuiver: on && this.case.atria ? quiver(this.case.atria, tMs) : null,
      ventriclesQuiver: on && this.case.ventricles ? quiver(this.case.ventricles, tMs) : null,
    };
  }
}

/** How far a wave that never stops has come in at tMs, 0..1. */
function backgroundLevel(g, tMs) {
  return smooth(tMs, g.fromMs, g.fromMs + BACKGROUND_RAMP_MS) * (g.toMs === Infinity ? 1 : 1 - smooth(tMs, g.toMs, g.toMs + BACKGROUND_RAMP_MS));
}

/** One wave that never stops at tMs, about -1..1. */
function backgroundWave(w, tMs) {
  let v = 0;
  for (let h = 0; h < w.harmonics.length; h++) v += w.harmonics[h] * Math.sin(2 * Math.PI * w.hz * (h + 1) * (tMs / 1000) + w.phase * (h + 1));
  return v;
}

/**
 * Pure: how far the four shapes of the `beat` clip (BEAT_SHAPES) are in at a moment, from heartAt() and the clip itself
 * (`weightsAt`: 0..1 of the clip -> its weights): the atria by the beats that move them, the ventricles with their
 * valves by theirs, each as far as the strongest of them has it.
 */
export function heartWeights(at, weightsAt) {
  const out = [0, 0, 0, 0];
  const take = (entries, from, to) => {
    for (const e of entries) {
      const u = clipMoment(e);
      if (u === null) continue;
      const w = weightsAt(u);
      for (let k = from; k <= to; k++) out[k] = Math.max(out[k], w[k] ?? 0);
    }
  };
  if (at.atriaQuiver !== null) out[0] = at.atriaQuiver; else take(at.atria, 0, 0);
  if (at.ventriclesQuiver !== null) out[1] = at.ventriclesQuiver; else take(at.ventricles, 1, 3);
  return out;
}

/**
 * Pure: where the wave of one entry of heartAt() starts and how far it has run -> { key, place, ms } or null:
 *   key 'sa' | 'purkinje' | 'left' | 'right' | 'accessory': the conduction system, `ms` on the scale of a sinus beat;
 *   key 'av' | 'here': the AV node (back into the atria) or the place of the beat (`place`, where the tap was, or null
 *   for the pin of PLACE_ANCHORS), `ms` since the beat was born.
 */
export function waveSource(rules, entry, chamber) {
  const o = rules.origins.get(entry.beat.origin);
  const place = entry.beat.own?.place ?? null;
  if (chamber === 'atria') {
    if (o.from === 'sa') return { key: 'sa', place: null, origin: o.key, ms: entry.ms };
    return { key: o.from === 'P' || o.from === 'atria' ? 'here' : 'av', place, origin: o.key, ms: entry.localMs };
  }
  if (o.ventricles === 'here') return { key: 'here', place, origin: o.key, ms: entry.localMs };
  return { key: o.ventricles, place: null, origin: o.key, ms: entry.ms };
}

/**
 * Pure: how lit (0..1) a place on walls that flutter or fibrillate is at tMs. Flutter: one wave goes round, five times
 * a second, reaching a place `arrivalMs` after the SA node; fibrillation: many small waves wander, by where the place
 * is (metres).
 */
export function quiverWave(kind, tMs, arrivalMs, x, y, z) {
  const s = tMs / 1000;
  if (kind === 'flutter') {
    const u = (((tMs - 1.5 * (Number.isFinite(arrivalMs) ? arrivalMs : 0)) % 200) + 200) % 200;
    return u < 20 ? u / 20 : u < 70 ? 1 : u < 110 ? 1 - (u - 70) / 40 : 0;
  }
  const v = Math.sin(230 * x + 170 * y + 34 * s) + Math.sin(210 * y - 190 * z - 27 * s + 1.1) + Math.sin(250 * z + 140 * x + 41 * s + 2.3);
  return clamp((v - 0.35) / 1.3, 0, 1);
}

/** How far walls that flutter (regular, 5 a second) or fibrillate (restless, weak) are contracted at tMs, 0..1. */
export function quiver(kind, tMs) {
  const s = tMs / 1000;
  return kind === 'flutter'
    ? 0.22 + 0.18 * Math.sin(2 * Math.PI * 5 * s)
    : 0.16 + 0.05 * Math.sin(2 * Math.PI * 6.3 * s) + 0.04 * Math.sin(2 * Math.PI * 8.9 * s + 1.3);
}

/**
 * Pure: where in the `beat` clip (0..1, as beatClipPosition) one entry of heartAt() is, or null when that beat does
 * not move the heart: before its atria would contract, or once the next one's would have.
 */
export function clipMoment({ ms, cycleMs }) {
  return ms < BEAT_CLIP.atrialMs || ms >= cycleMs + BEAT_CLIP.atrialMs ? null : beatClipPosition(ms, cycleMs);
}

// --------------------------------------------------------------------------- the point on the heart

/** How long the point of a blocked beat fades at the AV node, ms. */
const BLOCKED_FADE_MS = 250;

/**
 * Pure: where the point on the heart is at heartMs (the moment of a sinus beat), and how bright (0..1). It runs
 * along the nodes of the conduction system (`nodes`, moved with the beating heart if the caller wants), waits at
 * the ventricular muscle until the QRS ends, fades there while the ventricles repolarise (the T wave), and waits
 * dimly at the SA node for the next beat (question Q4 of the plan, accepted on 2026-12-22). A beat that does not reach
 * the ventricles (`ventricles` false) ends at the AV node: the point fades there.
 */
export function markerAt(nodes, heartMs, timing, ventricles = true) {
  if (!nodes?.length || heartMs === null || heartMs === undefined || !timing) return null;
  const last = nodes[nodes.length - 1];
  const av = ventricles ? null : nodes.find((n) => n.key === 'av');
  if (av && heartMs >= av.arrivalMs) {
    const f = (heartMs - av.arrivalMs) / BLOCKED_FADE_MS;
    return f < 1 ? { position: [...av.anchor], key: av.key, strength: 1 - f } : { position: [...nodes[0].anchor], key: 'diastole', strength: 0.3 };
  }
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

/** How much of an infarct a short ischaemia shows on the muscle at its height: the zone grows dusky, not black, for it lives. */
export const ISCHAEMIA_SHOWN = 0.4;

/** How long the ring at the place where a beat is born spreads, ms. */
export const RING_MS = 380;

/**
 * Pure: the point on the heart and the ring at the birthplace of a beat, for any beat of the Orchestra.
 *   nodes: as for markerAt(); imp: impulseAt(); placeOf(origin): where such a beat starts when no tap says where.
 * -> { marker: as markerAt() or null, ring: { position, grow: 0..1 } or null }. A beat born in the muscle keeps the point
 * at its place through the QRS and fades it with the T wave; one born in an atrium runs from there to the AV node.
 */
export function pointOf(nodes, imp, placeOf) {
  if (!imp?.beat) return { marker: null, ring: null };
  const { beat, origin, localMs } = imp;
  const place = beat.own?.place ?? placeOf(origin.key);
  const born = origin.from !== 'sa' && place ? { position: [...place], grow: localMs / RING_MS } : null;
  const ring = born && born.grow >= 0 && born.grow < 1 && origin.key !== 'conducted' ? born : null;
  if (imp.heartMs === null) {
    if (!place) return { marker: null, ring };
    const fade = localMs < beat.qrsOffMs ? 1 : 1 - (localMs - beat.qrsOffMs) / Math.max(beat.tEndMs - beat.qrsOffMs, 1);
    const marker = fade > 0 ? { position: [...place], key: 'here', strength: fade }
      : nodes.length ? { position: [...nodes[0].anchor], key: 'diastole', strength: 0.3 } : null;
    return { marker, ring };
  }
  const av = nodes.find((n) => n.key === 'av');
  if (origin.from === 'P' && place && av && imp.heartMs < av.arrivalMs) {
    const u = clamp((imp.heartMs - beat.shiftMs) / Math.max(av.arrivalMs - beat.shiftMs, 1), 0, 1);
    return { marker: { position: place.map((v, c) => v + (av.anchor[c] - v) * u), key: 'atria', strength: 1 }, ring };
  }
  return { marker: markerAt(nodes, imp.heartMs, beat.timing, beat.ventricles), ring };
}
