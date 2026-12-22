// Tests of the ECG engine (cardiosim-ecg.js) against heart.ecg.json and heart.conduction.json: plan
// Docs/plans/2026-12-3d-window-ecg-and-orchestra.md §6 (step E1) and the checks of the two markers in §5.3.
//
// runtime/ecg.reference.json is what the C# mirror (step E2) must agree with: beat events in, samples out.
// After a deliberate change of the engine or of heart.ecg.json, write it again with
//   CARDIOSIM_WRITE_ECG_REFERENCE=1 node --test shared/3d/runtime/cardiosim-ecg.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildEcgTiming,
  ecgSampleAt,
  normalizeConductionNodes,
  occlusionEffect,
  parseAnatomyAnchors,
  parseCoronaries,
  parseTerritories,
  parseTerritoryRules,
} from './cardiosim3d.js';
import {
  ECG_WAVES,
  EXTRA_LEADS,
  EcgRhythm,
  FALLBACK_LEAD_II,
  INDEPENDENT_LEADS,
  NECROSIS_Q,
  PLACE_ANCHORS,
  STANDARD_LEADS,
  beatTiming,
  beatValue,
  derivedLimbLeads,
  extraLeadsFrom,
  focusCase,
  infarctChanges,
  infarctInjury,
  infarctStage,
  leadsFrom,
  makeBeat,
  markerAt,
  parseEcgRules,
  pointOf,
  projectVector,
  waveAt,
  waveSource,
} from './cardiosim-ecg.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const ecgRaw = readFileSync(here('../heart.ecg.json'), 'utf8');
const rules = parseEcgRules(ecgRaw);
const nodes = normalizeConductionNodes(readFileSync(here('../heart.conduction.json'), 'utf8'));
const anchors = parseAnatomyAnchors(readFileSync(here('../heart.anatomy.json'), 'utf8'));
const buildConfig = JSON.parse(readFileSync(here('../source/heart.build.json'), 'utf8'));
const near = (a, b, eps = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} != ${b}`);

/** The places a beat can be born that the plan lists for the Orchestra (§8.2), besides the SA node. */
const PLAN_ORIGINS = ['sinus', 'atrial', 'junctional', 'bundle_left', 'bundle_right', 'ventricle_left', 'ventricle_right'];

/** The independent leads of one beat at u ms after it starts. */
const beatAt = (beat, u) => Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, beatValue(beat, l, beat.atMs + u)]));
/** The largest and smallest value of one lead of a beat between two moments after its start. */
function extremes(beat, lead, from, to) {
  let max = -Infinity, min = Infinity;
  for (let u = from; u <= to; u += 0.5) {
    const v = leadsFrom(beatAt(beat, u))[lead];
    max = Math.max(max, v);
    min = Math.min(min, v);
  }
  return { max, min, net: max + min };
}

/**
 * The trace as a sweep writes it: the operations come at their moments (`at`), and every sample is taken from
 * the beats as they are at that moment. -> { rhythm, samples: [{ t, values, before? }] }; `before` is the
 * value just before an operation at the same moment.
 */
function liveTrace({ bpm = 75, ops = [], fromMs, stepMs, count, changes = [] }) {
  const rhythm = new EcgRhythm(rules, { nodes, bpm, changes });
  const pending = [...ops].sort((a, b) => a.at - b.at);
  const samples = [];
  for (let n = 0; n < count; n++) {
    const t = fromMs + n * stepMs;
    rhythm.ensure(t);
    let before = null;
    while (pending.length && pending[0].at <= t) {
      const op = pending.shift();
      before ??= rhythm.valuesAt(op.at);
      if (op.op === 'rate') rhythm.setRate(op.bpm, op.at);
      else if (op.op === 'case') {
        const kase = op.focus ? focusCase(op.focus) : rules.cases.get(op.case) ?? null;
        if (kase?.bpm) rhythm.bpm = kase.bpm;
        if (op.fresh) { rhythm.case = kase; rhythm.reset(op.at); } else rhythm.setCase(kase, op.at);
      } else if (op.op === 'tap') rhythm.play(op.origin, op.at);
      else if (op.op === 'ischaemia') rhythm.addIschaemia(zonesOf(op.artery), op.at);
      else if (op.op === 'infarct') rhythm.setChanges(infarctChanges(rules, zonesOf(op.artery), op.progress, op.timi), op.at);
      else if (op.op === 'beat') rhythm.addBeat(op.origin, op.at);
      else if (op.op === 'changes') rhythm.setChanges(op.changes, op.at);
      rhythm.ensure(t);
      if (op.at !== t) before = null; // the jump is checked only where an operation falls on a sample
    }
    samples.push({ t, values: rhythm.valuesAt(t), before });
  }
  return { rhythm, samples };
}

// ----------------------------------------------------------------------------- heart.ecg.json

test('parseEcgRules reads heart.ecg.json: a draft, the eight independent leads, all twelve shown, the places of §8.2', () => {
  assert.equal(rules.status, 'draft', 'nothing clinical is signed yet (plan §14)');
  assert.deepEqual(Object.keys(rules.leads), INDEPENDENT_LEADS);
  assert.deepEqual(rules.available, STANDARD_LEADS);
  for (const lead of INDEPENDENT_LEADS) assert.deepEqual(Object.keys(rules.leads[lead]), ECG_WAVES);
  for (const key of PLAN_ORIGINS) {
    const o = rules.origins.get(key);
    assert.ok(o, `no place ${key}`);
    assert.ok(o.nameRu && o.nameEn && o.beatRu && o.beatEn, `${key} needs its names in both languages`);
  }
  assert.deepEqual(rules.origins.get('sinus').waves, {}, 'a sinus beat is the normal beat');
});

test('the lead axes of heart.ecg.json are those of the lead scheme on the model (heart.build.json `leads`)', () => {
  const { frontal, horizontal } = buildConfig.leads;
  for (const lead of ['I', 'II']) assert.equal(rules.axes.frontal[lead], frontal[lead], lead);
  for (const lead of INDEPENDENT_LEADS.slice(2)) assert.equal(rules.axes.horizontal[lead], horizontal[lead], lead);
});

test('parseEcgRules without a file keeps lead II of the old one-lead strip and the sinus beat', () => {
  for (const raw of [null, '', '{broken', '{"version": 2}', { version: 1 }]) {
    const r = parseEcgRules(raw);
    assert.deepEqual(r.leads, { II: FALLBACK_LEAD_II });
    assert.deepEqual(r.available, ['II']);
    assert.deepEqual([...r.origins.keys()], ['sinus']);
  }
  // a place that names no start is skipped; one without names gets its key
  const r = parseEcgRules({ version: 1, leads: { II: FALLBACK_LEAD_II }, origins: { odd: { from: 'nowhere' }, bare: { from: 'QRS' } } });
  assert.deepEqual([...r.origins.keys()], ['bare', 'sinus']);
  assert.equal(r.origins.get('bare').nameRu, 'bare');
});

test('projectVector: a vector of the heart in the limb leads obeys the hexaxial angles, in the chest leads their own', () => {
  const left = projectVector([1, 0, 0], rules.axes);
  near(left.I, 1);
  near(left.II, 0.5);
  near(left.V6, rules.axes.chestGain);
  const down = projectVector([0, 1, 0], rules.axes);
  near(down.I, 0);
  near(derivedLimbLeads(down.I, down.II).aVF, Math.sqrt(3) / 2); // aVF looks straight down
  for (const lead of INDEPENDENT_LEADS.slice(2)) near(down[lead], 0, 1e-12, lead); // chest leads lie in the horizontal plane
  const front = projectVector([0, 0, 1], rules.axes);
  assert.ok(front.V2 > front.V1 && front.V2 > front.V6, 'V2 looks most nearly from the front');
});

// ----------------------------------------------------------------------------- the normal beat

test('beatTiming: with the QRS of normal width it is buildEcgTiming; a wider QRS keeps its onset and moves T back', () => {
  for (const bpm of [40, 75, 180]) {
    const rr = 60000 / bpm;
    assert.deepEqual(beatTiming(rr, nodes), buildEcgTiming(bpm, nodes));
    const normal = beatTiming(rr, nodes);
    const wide = beatTiming(rr, nodes, { qrsMs: 160 });
    near(wide.qrsOnMs, normal.qrsOnMs);
    near(wide.qrsOffMs - wide.qrsOnMs, 160);
    assert.ok(wide.tMu > normal.tMu, `${bpm}: T comes later after a wide QRS`);
    assert.ok(wide.tEndMs - normal.tEndMs <= 160 - 90 + 1e-9, `${bpm}: QT grows by no more than the QRS does`);
  }
});

test('sinus rhythm gives lead II of the old strip unchanged, at 40, 75 and 180 per minute', () => {
  for (const bpm of [40, 75, 180]) {
    const rhythm = new EcgRhythm(rules, { nodes, bpm });
    rhythm.ensure(12000);
    const timing = buildEcgTiming(bpm, nodes);
    for (let t = 0; t < 10000; t += 1.3) {
      const phase = ((t % timing.cycleMs) + timing.cycleMs) % timing.cycleMs;
      near(rhythm.valueAt('II', t), ecgSampleAt(phase, timing), 1e-6, `${bpm} bpm at ${t} ms`);
    }
  }
});

test('the normal beat looks like a normal 12-lead ECG: aVR negative, R grows from V1 to V5, axis between 0 and +90', () => {
  const beat = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes);
  const qrs = (lead) => extremes(beat, lead, beat.qrsOnMs, beat.qrsOffMs);
  assert.ok(qrs('aVR').net < -0.4, 'QRS in aVR is negative');
  assert.ok(qrs('V1').net < 0 && qrs('V6').net > 0, 'rS in V1, qR in V6');
  const r = ['V1', 'V2', 'V3', 'V4', 'V5'].map((l) => qrs(l).max);
  for (let k = 1; k < r.length; k++) assert.ok(r[k] > r[k - 1], `R grows from V${k} to V${k + 1}`);
  const axis = (Math.atan2(qrs('aVF').net * 2 / Math.sqrt(3), qrs('I').net) * 180) / Math.PI;
  assert.ok(axis > 0 && axis < 90, `electrical axis ${axis.toFixed(0)}°`);
  const t = leadsFrom(beatAt(beat, beat.waves.T.mu));
  for (const lead of ['I', 'II', 'V4', 'V5', 'V6']) assert.ok(t[lead] > 0, `T upright in ${lead}`);
  assert.ok(t.aVR < 0, 'T negative in aVR');
});

// ----------------------------------------------------------------------------- leads agree

test('Einthoven and Goldberger hold at every sample, for every origin and a changed muscle', () => {
  const changes = [{ add: { ST: [0.1, 0.2, -0.05], T: { I: -0.1, II: 0.05, V3: 0.2 } }, scale: { R: { II: 0.7, V2: 0.5 } } }];
  const { samples } = liveTrace({
    bpm: 90, changes, fromMs: 0, stepMs: 0.9, count: 9000,
    ops: PLAN_ORIGINS.map((origin, k) => ({ op: 'beat', origin, at: 700 + k * 1100 })),
  });
  for (const { t, values: v } of samples) {
    near(v.III, v.II - v.I, 1e-12, `III at ${t}`);
    near(v.I + v.III, v.II, 1e-12, `I + III at ${t}`);
    near(v.aVR + v.aVL + v.aVF, 0, 1e-12, `aVR + aVL + aVF at ${t}`);
    near(v.aVF, v.II - v.I / 2, 1e-12, `aVF at ${t}`);
  }
});

// ----------------------------------------------------------------------------- continuity

/** No jump where an operation comes, and no jump anywhere between two samples 0.05 ms apart. */
function assertContinuous(samples, what) {
  const JUMP = 0.005; // mV: 0.05 mm at 10 mm/mV, far below what a screen shows
  for (const s of samples) {
    if (!s.before) continue;
    for (const lead of STANDARD_LEADS) near(s.values[lead], s.before[lead], JUMP, `${what}: ${lead} jumps at ${s.t} ms`);
  }
  for (let n = 1; n < samples.length; n++) {
    for (const lead of STANDARD_LEADS) {
      const step = Math.abs(samples[n].values[lead] - samples[n - 1].values[lead]);
      assert.ok(step < 0.01, `${what}: ${lead} steps by ${step.toFixed(4)} mV at ${samples[n].t} ms`);
    }
  }
}

test('the trace is continuous across a change of rate, wherever in the beat it comes', () => {
  // into the P wave, the PR segment, the QRS, the ST segment, the T wave and diastole of the beat at 1600 ms
  for (const into of [40, 150, 240, 330, 480, 700]) {
    for (const [from, to] of [[75, 150], [75, 40], [40, 180], [180, 60]]) {
      const at = 1600 + into;
      const { samples } = liveTrace({ bpm: from, ops: [{ op: 'rate', bpm: to, at }], fromMs: at - 300, stepMs: 0.05, count: 12000 });
      assertContinuous(samples, `${from} → ${to} per minute at ${into} ms into the beat`);
    }
  }
});

test('the trace is continuous across beats of different origin, wherever they come', () => {
  for (const origin of PLAN_ORIGINS) {
    for (const into of [60, 230, 300, 450, 650]) {
      const at = 1600 + into;
      const { samples } = liveTrace({ bpm: 75, ops: [{ op: 'beat', origin, at }], fromMs: at - 200, stepMs: 0.05, count: 8000 });
      assertContinuous(samples, `${origin} at ${into} ms into the beat`);
    }
  }
});

test('the trace is continuous when the state of the muscle changes: only beats that have not started take it', () => {
  const changes = [{ add: { ST: { V2: 0.3, V3: 0.3 } } }];
  const { rhythm, samples } = liveTrace({ bpm: 75, ops: [{ op: 'changes', changes, at: 1850 }], fromMs: 1600, stepMs: 0.05, count: 30000 });
  assertContinuous(samples, 'ST raised in V2, V3');
  const i = rhythm.indexAt(1850);
  assert.equal(rhythm.beats[i].amp.V2.ST, rules.leads.V2.ST, 'the beat in progress keeps its shape');
  near(rhythm.beats[i + 1].amp.V2.ST, rules.leads.V2.ST + 0.3, 1e-12, 'the next beat takes the change');
});

// ----------------------------------------------------------------------------- beats born elsewhere

test('a ventricular premature beat: no P, a wide QRS, T against the QRS, then a compensatory pause', () => {
  for (const origin of ['ventricle_left', 'ventricle_right']) {
    const rhythm = new EcgRhythm(rules, { nodes, bpm: 60 });
    rhythm.ensure(4000);
    const beat = rhythm.addBeat(origin, 1550); // 550 ms after the sinus beat at 1000 ms
    assert.ok(beat.qrsOffMs - beat.qrsOnMs >= 120, `${origin}: QRS ${beat.qrsOffMs - beat.qrsOnMs} ms`);
    for (const lead of INDEPENDENT_LEADS) assert.equal(beat.amp[lead].P, 0, `${origin}: no P in ${lead}`);
    for (const lead of ['V1', 'V6', 'II']) {
      const qrs = extremes(beat, lead, beat.qrsOnMs, beat.qrsOffMs).net;
      const t = leadsFrom(beatAt(beat, beat.waves.T.mu))[lead];
      if (Math.abs(qrs) > 0.3) assert.ok(Math.sign(t) === -Math.sign(qrs), `${origin}: T against the QRS in ${lead}`);
    }
    // the SA node keeps its time: the sinus beat at 2000 ms comes, but does not reach the ventricles
    const after = rhythm.beats.filter((b) => b.atMs > 1550);
    near(after[0].atMs, 2000, 1e-9);
    assert.equal(after[0].ventricles, false, `${origin}: the next sinus beat is not conducted`);
    near(after[1].atMs, 3000, 1e-9);
    assert.equal(after[1].ventricles, true, `${origin}: the one after it is, two RR after the last before the extrasystole`);
  }
});

test('a beat with a P wave of its own resets the SA node; one put in before a sinus QRS takes the ventricles from it', () => {
  for (const origin of ['atrial', 'junctional']) {
    const rhythm = new EcgRhythm(rules, { nodes, bpm: 60 });
    rhythm.ensure(4000);
    rhythm.addBeat(origin, 1600);
    const next = rhythm.beats.find((b) => b.atMs > 1600);
    near(next.atMs, 2600, 1e-9, `${origin}: the sinus node starts again one RR after it`);
    assert.equal(next.ventricles, true);
  }
  const rhythm = new EcgRhythm(rules, { nodes, bpm: 60 });
  rhythm.ensure(4000);
  rhythm.addBeat('ventricle_right', 1150); // the sinus beat of 1000 ms has its P, not yet its QRS (at 1210 ms)
  const sinus = rhythm.beats[rhythm.indexAt(1000)];
  assert.equal(sinus.ventricles, false, 'its P stays, its QRS and T go');
  assert.ok(sinus.amp.II.P > 0);
  // an R-on-T: the beat that is already in its ventricles keeps them
  const late = new EcgRhythm(rules, { nodes, bpm: 60 });
  late.ensure(4000);
  late.addBeat('ventricle_left', 1450);
  assert.equal(late.beats[late.indexAt(1000)].ventricles, true);
});

test('a junctional beat: a narrow QRS soon after it starts, the P inverted in II, III and aVF', () => {
  const beat = makeBeat(rules, { atMs: 0, origin: 'junctional', rrMs: 800 }, nodes);
  assert.ok(beat.qrsOnMs < 60, `QRS ${beat.qrsOnMs} ms after the impulse`);
  near(beat.qrsOffMs - beat.qrsOnMs, 90);
  const p = leadsFrom(beatAt(beat, beat.waves.P.mu));
  for (const lead of ['II', 'III', 'aVF']) assert.ok(p[lead] < 0, `P in ${lead}`);
});

test('a beat from one bundle branch looks like a block of the other one', () => {
  const left = makeBeat(rules, { atMs: 0, origin: 'bundle_left', rrMs: 800 }, nodes); // the right ventricle late
  const right = makeBeat(rules, { atMs: 0, origin: 'bundle_right', rrMs: 800 }, nodes); // the left ventricle late
  for (const b of [left, right]) assert.ok(b.qrsOffMs - b.qrsOnMs >= 120);
  assert.ok(extremes(left, 'V1', left.qrsOnMs, left.qrsOffMs).max > 0.8, 'a tall R\' in V1, as in right bundle branch block');
  assert.ok(extremes(left, 'V6', left.qrsOnMs, left.qrsOffMs).min < -0.4, 'a wide S in V6');
  assert.ok(extremes(right, 'V1', right.qrsOnMs, right.qrsOffMs).min < -1, 'a deep QS in V1, as in left bundle branch block');
  assert.ok(extremes(right, 'V6', right.qrsOnMs, right.qrsOffMs).min > -0.05, 'no q in V6');
});

test('the state of the muscle: a change in the chest leads leaves the limb leads alone, a vector is its projection', () => {
  const plain = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes);
  const chest = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes, [{ add: { ST: { V2: 0.2 } }, scale: { R: { V1: 0.5 } } }]);
  assert.deepEqual(chest.amp.I, plain.amp.I);
  assert.deepEqual(chest.amp.II, plain.amp.II);
  near(chest.amp.V2.ST, plain.amp.V2.ST + 0.2, 1e-12);
  near(chest.amp.V1.R, plain.amp.V1.R / 2, 1e-12);
  const vector = [0.05, 0.15, -0.02];
  const shifted = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes, [{ add: { ST: vector } }]);
  const p = projectVector(vector, rules.axes);
  for (const lead of INDEPENDENT_LEADS) near(shifted.amp[lead].ST - plain.amp[lead].ST, p[lead], 1e-12, lead);
  // the ST level shows between the end of the QRS and the T wave, and is gone after it
  const mid = (shifted.qrsOffMs + shifted.waves.T.mu) / 2;
  near(beatAt(shifted, mid).II - beatAt(plain, mid).II, p.II, 0.02);
  near(beatAt(shifted, shifted.tEndMs + 10).II, beatAt(plain, plain.tEndMs + 10).II, 1e-9);
});

// ----------------------------------------------------------------------------- the infarct (step C1, draft)

const territoriesRaw = readFileSync(here('../heart.territories.json'), 'utf8');
const zoneList = parseTerritories(territoriesRaw);
const vesselMap = parseCoronaries(readFileSync(here('../heart.coronaries.json'), 'utf8'));
const territoryRules = parseTerritoryRules(territoriesRaw);
/** The zones an occlusion of `code` shows, as the 3D window takes them. */
const zonesOf = (code, dominance = null) => occlusionEffect(zoneList, vesselMap, code, territoryRules, dominance).zones;
/** One wave of a beat with the infarct, in all twelve leads (mV), and the same of the normal beat. */
function waveOf(zones, progress, timi, wave) {
  const beat = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes, infarctChanges(rules, zones, progress, timi));
  return leadsFrom(Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, beat.amp[l][wave]])));
}
const normalWave = (wave) => waveOf([], 0, 0, wave);
const ACUTE = 0.6, SUBACUTE = 0.85;

test('the infarct of heart.ecg.json: a draft with its stages in order and a shift for every main zone of the territories', () => {
  const inf = rules.infarct;
  assert.ok(inf, 'heart.ecg.json has an infarct');
  assert.deepEqual(inf.stages.map((s) => s.key), ['healthy', 'hyperacute', 'acute', 'subacute', 'old']);
  assert.deepEqual(inf.stages.map((s) => s.at), [0, 0.25, 0.6, 0.85, 1]);
  const main = zoneList.filter((z) => !z.parent).map((z) => z.code).sort();
  assert.deepEqual([...inf.zones.keys()].sort(), main);
  for (const [code, z] of inf.zones) for (const lead of Object.keys(z.st)) assert.ok(INDEPENDENT_LEADS.includes(lead), `${code} ${lead}`);
  assert.equal(parseEcgRules({ version: 1, leads: rules.leads }).infarct, null);
});

test('infarctStage names the stage of the slider as the plan reads it (§7.2)', () => {
  const key = (p) => infarctStage(rules, p).key;
  assert.equal(key(0), 'healthy');
  assert.equal(key(0.1), 'hyperacute');
  assert.equal(key(0.25), 'hyperacute');
  assert.equal(key(0.4), 'acute');
  assert.equal(key(0.7), 'subacute');
  assert.equal(key(0.9), 'old');
  assert.equal(key(1), 'old');
  assert.equal(infarctStage(rules, 0.5).nameRu, 'Острая стадия');
});

test('no infarct on the ECG with the slider at 0, with TIMI 3, or with no zone: every lead is the normal one', () => {
  for (const [zones, p, timi] of [[zonesOf('LAD'), 0, 0], [zonesOf('RCA'), 1, 3], [[], 0.7, 0]]) {
    assert.deepEqual(infarctChanges(rules, zones, p, timi), []);
  }
  const plain = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes);
  assert.deepEqual(makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes, infarctChanges(rules, zonesOf('LCX'), 0, 0)).amp, plain.amp);
});

test('LAD, acute: ST up in V1-V4, down in III and aVF; the areas of D1 and D2 add nothing to their parent', () => {
  const st = waveOf(zonesOf('LAD'), ACUTE, 0, 'ST');
  const base = normalWave('ST');
  for (const lead of ['V1', 'V2', 'V3', 'V4']) assert.ok(st[lead] - base[lead] >= 0.1, `${lead} ${st[lead]}`);
  for (const lead of ['III', 'aVF']) assert.ok(st[lead] - base[lead] < -0.03, `${lead} ${st[lead]}`);
  const withoutBranches = zonesOf('LAD').filter((z) => !z.parent);
  assert.deepEqual(infarctInjury(rules, zonesOf('LAD')), infarctInjury(rules, withoutBranches));
});

test('RCA, acute: ST up in II, III and aVF, III the most; down in I and aVL; the posterior wall lowers ST in V1-V3', () => {
  const st = waveOf(zonesOf('RCA'), ACUTE, 0, 'ST');
  const base = normalWave('ST');
  const d = Object.fromEntries(STANDARD_LEADS.map((l) => [l, st[l] - base[l]]));
  for (const lead of ['II', 'III', 'aVF']) assert.ok(d[lead] >= 0.1, `${lead} ${d[lead]}`);
  assert.ok(d.III > d.II, 'III above II');
  for (const lead of ['I', 'aVL']) assert.ok(d[lead] < -0.05, `${lead} ${d[lead]}`);
  for (const lead of ['V2', 'V3']) assert.ok(d[lead] <= -0.1, `${lead} ${d[lead]}`);
});

test('LCX, acute: ST up in I, aVL, V5 and V6, down in III', () => {
  const st = waveOf(zonesOf('LCX'), ACUTE, 0, 'ST');
  const base = normalWave('ST');
  for (const lead of ['I', 'aVL', 'V5', 'V6']) assert.ok(st[lead] - base[lead] >= 0.1, `${lead} ${st[lead]}`);
  assert.ok(st.III - base.III < -0.05);
});

test('subacute: a Q wave and a smaller R where the lead faces the zone, the T wave turned over; the mirror in V1-V3', () => {
  const lad = { Q: waveOf(zonesOf('LAD'), SUBACUTE, 0, NECROSIS_Q), R: waveOf(zonesOf('LAD'), SUBACUTE, 0, 'R'), T: waveOf(zonesOf('LAD'), SUBACUTE, 0, 'T') };
  const n = { Q: normalWave(NECROSIS_Q), R: normalWave('R'), T: normalWave('T') };
  for (const lead of ['V2', 'V3', 'V4']) {
    assert.ok(lad.Q[lead] <= n.Q[lead] - 0.2, `Q ${lead} ${lad.Q[lead]}`);
    assert.ok(lad.R[lead] < n.R[lead], `R ${lead}`);
    assert.ok(lad.T[lead] < 0, `T ${lead} ${lad.T[lead]}`);
  }
  // the posterior wall faces none of the twelve: V1-V3 show its mirror, a taller R and a taller T
  const back = [zoneList.find((z) => z.code === 'POSTERIOR')];
  const R = waveOf(back, SUBACUTE, 0, 'R'), T = waveOf(back, SUBACUTE, 0, 'T');
  for (const lead of ['V1', 'V2', 'V3']) {
    assert.ok(R[lead] > n.R[lead], `R ${lead}`);
    assert.ok(T[lead] > n.T[lead] + 0.1, `T ${lead}`);
  }
});

// The Q waves of a scar as the Fourth Universal Definition of Myocardial Infarction (2018) reads them: any Q of 20 ms or
// more (or QS) in V2-V3, elsewhere 30 ms or more and 0.1 mV deep, in any two leads of a contiguous group (I, aVL;
// V1-V6; II, III, aVF).
test('a pathological Q from the subacute stage on, by the Fourth Universal Definition, in the leads facing the zone', () => {
  // a Q is a negative wave that comes before any R; without one, width and depth are 0
  const qrs = (zones, p, lead) => {
    const beat = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes, infarctChanges(rules, zones, p, 0));
    let start = null, end = null, depth = 0, rFirst = false;
    for (let u = beat.qrsOnMs - 30; u <= beat.qrsOffMs && end === null && !rFirst; u += 0.5) {
      const v = leadsFrom(beatAt(beat, u))[lead];
      if (start === null && v > 0.03) rFirst = true;
      else if (start === null && v < -0.02) start = u;
      if (start !== null) { depth = Math.min(depth, v); if (v >= 0) end = u; }
    }
    return start === null ? { width: 0, depth: 0 } : { width: (end ?? beat.qrsOffMs) - start, depth: -depth };
  };
  const groups = { LAD: ['V1', 'V2', 'V3', 'V4', 'V5', 'V6'], RCA: ['II', 'III', 'aVF'], LCX: ['I', 'aVL'] };
  for (const [code, leads] of Object.entries(groups)) {
    const found = leads.filter((lead) => {
      const q = qrs(zonesOf(code), SUBACUTE, lead);
      return ['V2', 'V3'].includes(lead) ? q.width >= 20 : q.width >= 30 && q.depth >= 0.1;
    });
    assert.ok(found.length >= 2, `${code}: ${found.join(', ') || 'none'}`);
    // and none before the acute stage
    for (const lead of leads) near(qrs(zonesOf(code), 0.25, lead).depth, qrs([], 0, lead).depth, 0.001, `${code} ${lead} first minutes`);
  }
  // the Q of dead muscle starts where the normal q starts; the leads away from the zone keep their q as it was
  const plain = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes);
  const scar = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes, infarctChanges(rules, zonesOf('RCA'), 1, 0));
  near(scar.waves[NECROSIS_Q].mu - 2 * scar.waves[NECROSIS_Q].sigma, plain.waves.Q.mu - 2 * plain.waves.Q.sigma, 1e-12);
  assert.equal(scar.waves[NECROSIS_Q].sigma, rules.infarct.qSigmaMs);
  for (const lead of ['V5', 'V6']) {
    const before = qrs([], 0, lead), after = qrs(zonesOf('RCA'), 1, lead);
    near(after.width, before.width, 0.5, `${lead} width`);
    near(after.depth, before.depth, 0.01, `${lead} depth`);
  }
});

test('the infarct moves with the slider without a jump: no wave of any lead moves more than 0.005 mV per 0.1 %', () => {
  const all = (zones, p, timi) => {
    const beat = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes, infarctChanges(rules, zones, p, timi));
    return [...ECG_WAVES, NECROSIS_Q].map((w) => leadsFrom(Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, beat.amp[l][w]]))));
  };
  for (const code of ['LAD', 'LCX', 'RCA', 'LM']) {
    const zones = zonesOf(code);
    for (const timi of [0, 1, 2]) {
      let last = null;
      for (let k = 0; k <= 1000; k++) {
        const now = all(zones, k / 1000, timi);
        if (last) {
          now.forEach((wave, i) => {
            for (const lead of STANDARD_LEADS) {
              assert.ok(Math.abs(wave[lead] - last[i][lead]) <= 0.005, `${code} TIMI ${timi} ${k / 10}% ${[...ECG_WAVES, NECROSIS_Q][i]} ${lead}`);
            }
          });
        }
        last = now;
      }
    }
  }
  // the trace too: no sample of LAD moves more than 0.01 mV per 0.1 %
  let lastTrace = null;
  for (let k = 0; k <= 1000; k++) {
    const beat = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes, infarctChanges(rules, zonesOf('LAD'), k / 1000, 0));
    const trace = [];
    for (let u = beat.qrsOnMs - 40; u <= beat.tEndMs; u += 2) trace.push(beatAt(beat, u));
    if (lastTrace) trace.forEach((v, i) => { for (const l of INDEPENDENT_LEADS) assert.ok(Math.abs(v[l] - lastTrace[i][l]) <= 0.01, `${k / 10}% ${l} ${i}`); });
    lastTrace = trace;
  }
});

test('TIMI 1 is TIMI 0 on the ECG; TIMI 2 lowers ST without Q waves, and in the left main raises it in aVR', () => {
  assert.deepEqual(infarctChanges(rules, zonesOf('LAD'), 0.7, 1), infarctChanges(rules, zonesOf('LAD'), 0.7, 0));
  const st = waveOf(zonesOf('LM'), ACUTE, 2, 'ST');
  const base = normalWave('ST');
  for (const lead of ['I', 'V2', 'V3', 'V4', 'V5']) assert.ok(st[lead] - base[lead] <= -0.05, `${lead} ${st[lead]}`);
  assert.ok(st.aVR - base.aVR >= 0.05, `aVR ${st.aVR}`);
  assert.deepEqual(waveOf(zonesOf('LM'), 1, 2, NECROSIS_Q), normalWave(NECROSIS_Q));
  assert.deepEqual(waveOf(zonesOf('LM'), 1, 2, 'R'), normalWave('R'));
});

test('a branch area alone gives its parent zone at branchShare; the left main is LAD and LCX together', () => {
  const d1 = infarctInjury(rules, zonesOf('D1'));
  const anterior = rules.infarct.zones.get('ANTERIOR').st;
  for (const lead of INDEPENDENT_LEADS) near(d1[lead], (anterior[lead] ?? 0) * rules.infarct.branchShare, 1e-12, lead);
  const lm = infarctInjury(rules, zonesOf('LM'));
  const sum = (a, b) => Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, a[l] + b[l]]));
  const both = sum(infarctInjury(rules, zonesOf('LAD')), infarctInjury(rules, zonesOf('LCX')));
  for (const lead of INDEPENDENT_LEADS) near(lm[lead], both[lead], 1e-12, lead);
});

// ----------------------------------------------------------------------------- the two markers

test('the point on the heart and the point on the trace agree at P, at the R peak and at the end of T (plan §5.3)', () => {
  const tAtria = nodes.find((n) => n.key === 'atria').arrivalMs;
  for (const bpm of [40, 75, 180]) {
    const rhythm = new EcgRhythm(rules, { nodes, bpm });
    rhythm.ensure(6000);
    const beat = rhythm.beats[rhythm.indexAt(3000)];
    const at = (u) => rhythm.impulseAt(beat.atMs + u);

    const p = at(beat.waves.P.mu);
    assert.equal(p.beat, beat);
    assert.equal(p.wave, 'P', `${bpm}: the trace writes the P wave`);
    assert.ok(['sa', 'atria'].includes(p.stage), `${bpm}: the impulse is in the atria at the P peak, not ${p.stage}`);
    assert.ok(p.heartMs <= tAtria + 25);

    // the R peak of lead II, found on the trace
    let peak = 0, best = -Infinity;
    for (let u = beat.qrsOnMs; u < beat.qrsOffMs; u += 0.25) {
      const v = rhythm.valueAt('II', beat.atMs + u);
      if (v > best) { best = v; peak = u; }
    }
    const r = at(peak);
    assert.equal(r.wave, 'QRS');
    assert.ok(['purkinje', 'apex'].includes(r.stage), `${bpm}: at the R peak the impulse is in the ventricles, not ${r.stage}`);
    assert.equal(markerAt(nodes, r.heartMs, beat.timing).strength, 1);

    const end = at(beat.tEndMs - 1);
    if (beat.tEndMs < 60000 / bpm) {
      assert.equal(end.stage, 'repolarisation');
      assert.ok(markerAt(nodes, end.heartMs, beat.timing).strength < 0.05, `${bpm}: the point has faded by the end of T`);
      assert.equal(at(beat.tEndMs + 1).stage, 'diastole');
    } else {
      // a fast heart: the next beat has started before this T wave ends, and the point is on its way already
      assert.equal(end.index, rhythm.indexAt(beat.atMs) + 1, `${bpm}: the next beat is in progress`);
      assert.ok(['sa', 'atria', 'av'].includes(end.stage), `${bpm}: its impulse is above the ventricles, not ${end.stage}`);
    }
    // the heart shows the beat's own clock, and knows when the next beat comes
    near(r.localMs, peak, 1e-9);
    near(r.cycleMs, 60000 / bpm, 1e-9);
  }
});

test('markerAt runs from the SA node to the ventricles in order, waits there through the QRS and fades during T', () => {
  const timing = buildEcgTiming(75, nodes);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const apex = nodes[nodes.length - 1].anchor;
  let last = Infinity;
  for (let t = 0; t <= nodes[nodes.length - 1].arrivalMs; t += 5) {
    const m = markerAt(nodes, t, timing);
    assert.equal(m.strength, 1);
    const d = dist(m.position, apex);
    assert.ok(d <= last + 0.012, `the point goes back at ${t} ms`); // the path bends, but never far back
    last = Math.min(last, d);
  }
  assert.deepEqual(markerAt(nodes, timing.qrsOffMs - 1, timing).position, apex);
  const fading = [timing.qrsOffMs + 1, (timing.qrsOffMs + timing.tEndMs) / 2, timing.tEndMs - 1].map((t) => markerAt(nodes, t, timing).strength);
  assert.ok(fading[0] > fading[1] && fading[1] > fading[2]);
  assert.deepEqual(markerAt(nodes, timing.tEndMs + 50, timing).position, nodes[0].anchor, 'it waits at the SA node');
  assert.equal(markerAt([], 10, timing), null);
  assert.equal(markerAt(nodes, null, timing), null, 'a beat born in the muscle has no point on the path');
});

test('waveAt names what the trace writes, from the P wave to diastole', () => {
  const beat = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes);
  const seen = [];
  for (let u = 0; u < 800; u += 2) {
    const w = waveAt(beat, u);
    if (seen[seen.length - 1] !== w) seen.push(w);
  }
  assert.deepEqual(seen, ['TP', 'P', 'PR', 'QRS', 'ST', 'T', 'TP']);
});

// ----------------------------------------------------------------------------- the leads of the back and of the right chest (step C3)

/** One beat of a rhythm in the extra leads: { lead: { r, s, st, t } }, mV. */
function extraBeat(rhythm) {
  rhythm.ensure(4000);
  const b = rhythm.beats[rhythm.indexAt(2500)], out = {};
  const stAt = b.atMs + (b.qrsOffMs + b.waves.T.mu - 2 * b.waves.T.sigma) / 2;
  const qrs = [];
  for (let t = b.atMs + b.qrsOnMs - 15; t < b.atMs + b.qrsOffMs + 10; t++) qrs.push(rhythm.extraAt(t));
  for (const l of EXTRA_LEADS) {
    out[l] = { r: Math.max(...qrs.map((v) => v[l])), s: Math.min(...qrs.map((v) => v[l])), st: rhythm.valueAt(l, stAt), t: rhythm.valueAt(l, b.atMs + b.waves.T.mu) };
  }
  return out;
}
const occluded = (code, progress, timi = 0) => {
  const r = new EcgRhythm(rules, { nodes, bpm: 75 });
  r.setChanges(infarctChanges(rules, zonesOf(code), progress, timi), 0);
  return extraBeat(r);
};
const BACK = ['V7', 'V8', 'V9'], RIGHT = ['V3R', 'V4R', 'V5R', 'V6R'];

test('extra leads, normal: R that falls from V6 to V9 with an upright T, and rS that falls from V1 to V6R', () => {
  const n = extraBeat(new EcgRhythm(rules, { nodes, bpm: 75 }));
  const r = [rules.leads.V6.R, ...BACK.map((l) => n[l].r)], s = [rules.leads.V1.S, ...RIGHT.map((l) => n[l].s)];
  for (let k = 1; k < r.length; k++) assert.ok(r[k] < r[k - 1], `R ${r}`);
  for (let k = 1; k < s.length; k++) assert.ok(s[k] > s[k - 1], `S ${s}`);
  for (const l of BACK) assert.ok(n[l].r > 4 * -n[l].s && n[l].t > 0.1, l);
  for (const l of RIGHT) assert.ok(n[l].r > 0.04 && -n[l].s > 3 * n[l].r, l);
  for (const l of EXTRA_LEADS) near(n[l].st, 0, 0.02, l);
});

test('extra leads: the beat of the file is the beat that is shown, and a file without them shows none', () => {
  const r = new EcgRhythm(rules, { nodes, bpm: 60 });
  const b = r.beats[r.indexAt(2500)], file = JSON.parse(ecgRaw).extraLeads.leads;
  for (const l of EXTRA_LEADS) {
    const seen = extraLeadsFrom(rules, Object.fromEntries(INDEPENDENT_LEADS.map((k) => [k, b.amp[k].R])))[l] + b.extra[l].R;
    near(seen, file[l].R, 1e-9, l);
  }
  const without = JSON.parse(ecgRaw);
  delete without.extraLeads;
  const old = parseEcgRules(without);
  assert.equal(old.extra, null);
  assert.deepEqual(new EcgRhythm(old, { nodes, bpm: 60 }).extraAt(1000), {});
  assert.deepEqual(new EcgRhythm(old, { nodes, bpm: 60 }).valuesAt(1000), r.valuesAt(1000), 'the twelve do not depend on them');
});

test('extra leads: a posterior infarct in V7-V9, that of the right ventricle in V3R-V6R, and neither without its zone', () => {
  const rca = occluded('RCA', ACUTE), pda = occluded('PDA', ACUTE), lad = occluded('LAD', ACUTE), am = occluded('AM', ACUTE);
  assert.deepEqual(zonesOf('RCA').filter((z) => !z.parent).map((z) => z.code).sort(), ['INFERIOR', 'POSTERIOR', 'RIGHT_VENTRICLE']);
  for (const l of BACK) assert.ok(rca[l].st >= 0.05, `RCA ${l}: ${rca[l].st}`); // 0.5 mm, the threshold of these leads
  for (const l of RIGHT) assert.ok(rca[l].st >= 0.05 && am[l].st >= 0.05, `${l}: RCA ${rca[l].st}, AM ${am[l].st}`);
  assert.ok(rca.V4R.st >= 0.1, 'V4R shows the right ventricle best');
  assert.ok(RIGHT.every((l) => rca.V4R.st >= rca[l].st - 1e-9));
  for (const l of EXTRA_LEADS) assert.ok(Math.abs(pda[l].st) < 0.03, `PDA ${l}: ${pda[l].st}`);
  for (const l of ['V8', 'V9', 'V4R', 'V5R', 'V6R']) assert.ok(lad[l].st < 0, `LAD ${l}: the mirror`);
  const scar = occluded('RCA', 1);
  for (const l of RIGHT) assert.ok(scar[l].r < 0.02 && scar[l].t < -0.1, `${l}: QS and an inverted T over the scar`);
  for (const l of EXTRA_LEADS) near(occluded('RCA', 1, 3)[l].r, extraBeat(new EcgRhythm(rules, { nodes, bpm: 75 }))[l].r, 1e-9, 'TIMI 3');
});

test('extra leads: right bundle branch block high in V3R, left broad in V8, no P wave where a beat has none, no jump anywhere', () => {
  const of = (key) => { const r = new EcgRhythm(rules, { nodes, bpm: 75 }); r.setCase(rules.cases.get(key), 0, { fresh: true }); return r; };
  const rbbb = extraBeat(of('rbbb')), lbbb = extraBeat(of('lbbb'));
  assert.ok(rbbb.V3R.r > 0.4 && rbbb.V8.s < -0.3 && lbbb.V8.r > 0.8 && lbbb.V3R.s < -0.6);
  const vt = of('ventricular_tachycardia');
  vt.ensure(3000);
  const noP = vt.beats.filter((b) => INDEPENDENT_LEADS.every((l) => !b.amp[l].P)); // the atria go on beside it, with theirs
  assert.ok(noP.length > 3);
  for (const b of noP) for (const l of EXTRA_LEADS) assert.equal(b.extra[l].P, 0);
  for (const kase of rules.cases.values()) {
    const r = of(kase.key);
    let last = r.extraAt(1000);
    for (let t = 1002; t < 3500; t += 2) {
      const now = r.extraAt(t);
      for (const l of EXTRA_LEADS) assert.ok(Math.abs(now[l] - last[l]) < 0.3, `${kase.key} ${l} at ${t}`);
      last = now;
    }
  }
});

test('extra leads: a short ischaemia of the RCA raises ST in V4R, then lets it go', () => {
  const r = new EcgRhythm(rules, { nodes, bpm: 75 });
  r.ensure(3000);
  assert.ok(r.addIschaemia(zonesOf('RCA'), 1000));
  const st = (at) => { r.ensure(at + 2000); const b = r.beats[r.indexAt(at)]; return r.valueAt('V4R', b.atMs + (b.qrsOffMs + b.waves.T.mu - 2 * b.waves.T.sigma) / 2); };
  const { riseMs, holdMs, fallMs } = rules.ischaemia;
  assert.ok(st(1000 + riseMs + holdMs / 2) > 0.05);
  near(st(1000 + riseMs + holdMs + fallMs + 2500), 0, 0.02);
});

// ----------------------------------------------------------------------------- the reference for the C# mirror

/** The cases of ecg.reference.json: beat events in, samples out (plan §6, "one answer on every platform"). */
const REFERENCE_CASES = [
  { name: 'sinus at 75 per minute', bpm: 75, ops: [], fromMs: 1203, stepMs: 8, count: 250 },
  { name: 'rate from 75 to 150 per minute in a T wave', bpm: 75, ops: [{ op: 'rate', bpm: 150, at: 2050 }], fromMs: 1203, stepMs: 8, count: 250 },
  { name: 'sinus at 60 with extrasystoles from the right ventricle and the atrium', bpm: 60,
    ops: [{ op: 'beat', origin: 'ventricle_right', at: 1650 }, { op: 'beat', origin: 'atrial', at: 3420 }], fromMs: 1203, stepMs: 8, count: 375 },
  { name: 'junctional and bundle branch beats at 90 per minute', bpm: 90,
    ops: [{ op: 'beat', origin: 'junctional', at: 1500 }, { op: 'beat', origin: 'bundle_left', at: 2400 }, { op: 'beat', origin: 'bundle_right', at: 3300 }],
    fromMs: 1203, stepMs: 8, count: 330 },
  { name: 'the muscle changes in a beat', bpm: 75,
    ops: [{ op: 'changes', at: 1500, changes: [{ add: { ST: { V2: 0.2, V3: 0.25 }, T: [0, 0.1, -0.1] }, scale: { R: { V1: 0.5, II: 0.8 } } }] }],
    fromMs: 1203, stepMs: 8, count: 250 },
  { name: 'an infarct of the LAD grows, then the flow comes back to TIMI 2', bpm: 75,
    ops: [{ op: 'infarct', artery: 'LAD', progress: 0.6, timi: 0, at: 1500 }, { op: 'infarct', artery: 'LAD', progress: 0.9, timi: 1, at: 2300 },
      { op: 'infarct', artery: 'LAD', progress: 0.9, timi: 2, at: 3100 }], fromMs: 1203, stepMs: 16, count: 200 },
  { name: 'an infarct of the RCA', bpm: 75, ops: [{ op: 'infarct', artery: 'RCA', progress: 1, timi: 0, at: 900 }], fromMs: 1203, stepMs: 8, count: 110 },
  { name: 'a tap on the LCX: a short ischaemia', bpm: 90, ops: [{ op: 'ischaemia', artery: 'LCX', at: 1500 }], fromMs: 1203, stepMs: 40, count: 300 },
  ...['sinus_arrhythmia', 'sa_block', 'atrial_flutter', 'atrial_fibrillation', 'av_block_1', 'av_block_2_mobitz1', 'av_block_3', 'wpw', 'lbbb',
    'ventricular_extrasystole_left', 'ventricular_bigeminy', 'ventricular_tachycardia', 'torsades', 'ventricular_fibrillation', 'hypertrophy_left',
    'hypertrophy_both'].map((key) => (
    { name: `the case ${key}, from the start`, bpm: 75, ops: [{ op: 'case', case: key, fresh: true, at: 1000 }], fromMs: 1003, stepMs: 20, count: 200 })),
  { name: 'cases, a rate and taps, one after another', bpm: 75,
    ops: [{ op: 'case', case: 'atrial_flutter', at: 1700 }, { op: 'tap', origin: 'ventricle_left', at: 3300 }, { op: 'rate', bpm: 110, at: 4400 },
      { op: 'case', case: 'av_block_1', at: 6100 }, { op: 'tap', origin: 'atrial', at: 7900 }, { op: 'case', focus: 'junctional', at: 9500 },
      { op: 'tap', origin: 'bundle_right', at: 11000 }, { op: 'case', case: null, at: 12700 }, { op: 'tap', origin: 'ventricle_right', at: 13900 }],
    fromMs: 1203, stepMs: 25, count: 560 },
];

const round = (v) => Math.round(v * 1e5) / 1e5 || 0;
/** The reference has the extra leads at one sample of so many. */
const EXTRA_EVERY = 4;

function referenceOf(c) {
  const { rhythm, samples } = liveTrace(c);
  const last = c.fromMs + (c.count - 1) * c.stepMs;
  // What the heart shows, from the beats as they are at the end: the C# mirror is checked on that too
  const hearts = [];
  for (let n = Math.floor(c.count / 2); n < c.count; n += Math.max(Math.floor(c.count / 24), 1)) {
    const t = c.fromMs + n * c.stepMs, at = rhythm.heartAt(t), imp = rhythm.impulseAt(t);
    const { marker, ring } = pointOf(nodes, imp, (origin) => (PLACE_ANCHORS[origin] ? anchors.get(PLACE_ANCHORS[origin]).position : null));
    const wave = (e, chamber) => { const s = waveSource(rules, e, chamber); return [s.key, round(s.ms)]; };
    hearts.push({
      t, atria: at.atria.map((e) => round(e.ms)), ventricles: at.ventricles.map((e) => round(e.ms)), quiver: [at.atriaQuiver, at.ventriclesQuiver].map((q) => (q === null ? null : round(q))),
      waves: [at.atria.map((e) => wave(e, 'atria')), at.ventricles.map((e) => wave(e, 'ventricles'))],
      stage: imp.stage, wave: imp.wave, cycleMs: round(imp.cycleMs), heartMs: imp.heartMs === null ? null : round(imp.heartMs),
      marker: marker ? [...marker.position.map(round), round(marker.strength)] : null, ring: ring ? round(ring.grow) : null,
    });
  }
  return {
    name: c.name,
    bpm: c.bpm,
    ops: c.ops,
    fromMs: c.fromMs,
    stepMs: c.stepMs,
    count: c.count,
    beats: rhythm.beats
      .filter((b) => b.atMs + b.toMs >= c.fromMs && b.atMs + b.fromMs <= last)
      .map((b) => ({ atMs: round(b.atMs), origin: b.origin, rrMs: round(b.rrMs), ventricles: b.ventricles })),
    hearts,
    leads: Object.fromEntries(STANDARD_LEADS.map((l) => [l, samples.map((s) => round(s.values[l]))])),
    // The extra leads at every fourth sample, from the beats as they are at the end
    extra: Object.fromEntries(EXTRA_LEADS.map((l) => [l, samples.filter((_, n) => n % EXTRA_EVERY === 0).map((s, n) => round(rhythm.valueAt(l, c.fromMs + n * EXTRA_EVERY * c.stepMs)))])),
  };
}

test('ecg.reference.json is what the engine gives now: the C# mirror is checked against it', () => {
  const path = here('./ecg.reference.json');
  const fresh = {
    about: 'Written by cardiosim-ecg.test.mjs from heart.ecg.json and heart.conduction.json: the samples (mV, 5 decimals) the ECG engine gives for each case. A sample at t is taken after every operation with at <= t. The C# mirror must agree within 1e-4 mV. Do not edit by hand.',
    rules: 'heart.ecg.json',
    conduction: 'heart.conduction.json',
    leads: STANDARD_LEADS,
    extraEvery: EXTRA_EVERY,
    cases: REFERENCE_CASES.map(referenceOf),
  };
  const text = `${JSON.stringify(fresh, null, 1)
    .replace(/\[\s+([-0-9.,\s]+?)\s+\]/g, (_, nums) => `[${nums.replace(/\s+/g, '')}]`)}\n`;
  if (process.env.CARDIOSIM_WRITE_ECG_REFERENCE === '1') writeFileSync(path, text, 'utf8');
  assert.ok(existsSync(path), 'ecg.reference.json is missing: write it (see the top of this file)');
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(saved.cases.length, fresh.cases.length, 'other cases: write the file again');
  for (const [k, c] of fresh.cases.entries()) {
    const s = saved.cases[k];
    assert.equal(s.name, c.name);
    assert.deepEqual(s.beats, c.beats, `${c.name}: the beats differ`);
    assert.deepEqual(s.hearts, c.hearts, `${c.name}: the heart differs`);
    for (const lead of STANDARD_LEADS) {
      for (let n = 0; n < c.count; n++) near(s.leads[lead][n], c.leads[lead][n], 1e-5, `${c.name}, ${lead}, sample ${n}`);
    }
    for (const lead of EXTRA_LEADS) {
      assert.equal(s.extra?.[lead].length, c.extra[lead].length, 'other leads: write the file again');
      for (const [n, v] of c.extra[lead].entries()) near(s.extra[lead][n], v, 1e-5, `${c.name}, ${lead}, extra sample ${n}`);
    }
  }
});
