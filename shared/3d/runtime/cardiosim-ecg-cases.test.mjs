// Tests of the Orchestra part of the ECG engine (cardiosim-ecg.js): the ready-made cases, taps on the heart, the short
// ischaemia, what the heart is shown by, and the thicker walls (plan Docs/plans/2026-12-3d-window-ecg-and-orchestra.md §8, O2).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  beatClipPosition, facingOf, joinedPoints, normalizeConductionNodes, occlusionEffect, parseAnatomyAnchors, parseCoronaries, parseHypertrophy, parseTerritories,
  parseTerritoryRules, smoothOver, wallShift,
} from './cardiosim3d.js';
import {
  DELTA_WAVE, EcgRhythm, INDEPENDENT_LEADS, STANDARD_LEADS, PLACE_ANCHORS, RING_MS, clipMoment, focusCase, heartTime, heartWeights, leadsFrom,
  makeBeat, markerAt, parseEcgRules, pointOf, quiver, quiverWave, regionOfTap, waveSource,
} from './cardiosim-ecg.js';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const rules = parseEcgRules(read('../heart.ecg.json'));
const nodes = normalizeConductionNodes(read('../heart.conduction.json'));
const territoriesRaw = read('../heart.territories.json');
const zonesOf = (code) => occlusionEffect(parseTerritories(territoriesRaw), parseCoronaries(read('../heart.coronaries.json')), code,
  parseTerritoryRules(territoriesRaw), null).zones;
const near = (a, b, eps = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} != ${b}`);
const cases = [...rules.cases.values()];

function rhythmOf(key, anchor = 0) {
  const r = new EcgRhythm(rules, { nodes, bpm: 75, historyMs: 6000 });
  r.case = rules.cases.get(key);
  assert.ok(r.case, key);
  r.bpm = r.case.bpm;
  return r.reset(anchor);
}
const qrsTimes = (r, from, to) => r.beats.filter((b) => b.ventricles).map((b) => b.atMs + b.qrsOnMs).filter((t) => t >= from && t < to);
const pTimes = (r, from, to) => r.beats.filter((b) => b.atriaFromMs !== null).map((b) => b.atMs + b.waves.P.mu).filter((t) => t >= from && t < to);
const gaps = (list) => list.slice(1).map((t, k) => t - list[k]);
/** The largest and the smallest value of every lead between two moments. */
function range(r, from, to, step = 2) {
  const out = Object.fromEntries(STANDARD_LEADS.map((l) => [l, { max: -Infinity, min: Infinity }]));
  for (let t = from; t < to; t += step) {
    const v = r.valuesAt(t);
    for (const l of STANDARD_LEADS) { out[l].max = Math.max(out[l].max, v[l]); out[l].min = Math.min(out[l].min, v[l]); }
  }
  return out;
}

test('there are at least twenty cases, from normal to WPW, with a name and a description in both languages', () => {
  assert.ok(cases.length >= 20, `only ${cases.length}`);
  assert.equal(cases[0].key, 'normal');
  for (const key of ['wpw', 'atrial_flutter', 'atrial_fibrillation', 'ventricular_fibrillation', 'atrial_extrasystole', 'ventricular_extrasystole_left',
    'hypertrophy_left', 'hypertrophy_right', 'hypertrophy_both']) assert.ok(rules.cases.has(key), key);
  const groups = new Set(rules.caseGroups.map((g) => g.key));
  for (const c of cases) {
    assert.ok(groups.has(c.group), `${c.key}: group ${c.group}`);
    for (const f of ['nameEn', 'nameRu', 'aboutEn', 'aboutRu']) assert.ok(c[f], `${c.key}: ${f}`);
    assert.match(c.nameRu + c.aboutRu, /[а-яё]/i, c.key);
    assert.doesNotMatch(c.nameEn + c.aboutEn, /[а-яё]/i, c.key);
    if (c.rate) assert.ok(c.rate[0] <= c.bpm && c.bpm <= c.rate[1], `${c.key}: ${c.bpm} outside ${c.rate}`);
  }
  for (const g of groups) assert.ok(cases.some((c) => c.group === g), `group ${g} is empty`);
});

test('parseEcgRules drops a broken case and keeps the rest', () => {
  const r = parseEcgRules({ version: 1, leads: { II: { R: 1 } }, cases: [null, { key: 'a' }, { key: 'b', patterns: [{ beats: [{ beat: 'nothing' }] }] },
    { key: 'c', patterns: [{ beats: [{ beat: 'sinus', rr: -1 }, { beat: 'sinus' }] }] }, { key: 'c', patterns: [{ beats: [{ beat: 'sinus' }] }] }] });
  assert.deepEqual([...r.cases.keys()], ['c']);
  assert.equal(r.cases.get('c').patterns[0].beats.length, 1);
  assert.equal(parseEcgRules(null).cases.size, 0);
});

test('every case: Einthoven and Goldberger hold, no step in the trace, from the start and when it is switched on', () => {
  for (const c of cases) {
    for (const live of [false, true]) {
      const r = live ? new EcgRhythm(rules, { nodes, bpm: 75 }) : rhythmOf(c.key);
      if (live) { r.bpm = c.bpm; r.setCase(c, 1000); }
      let last = null;
      const most = c.key === 'hypertrophy_both' ? 0.6 : c.key.startsWith('hypertrophy') ? 0.42 : 0.22; // mV in 2 ms: the flank from an R of 2.5 to an S of 2.8 mV, of an R of 3 mV and of 1.5 mV
      for (let t = 900; t < 4200; t += 2) {
        r.ensure(t);
        const v = r.valuesAt(t);
        near(v.III, v.II - v.I, 1e-9, c.key);
        near(v.aVR + v.aVL + v.aVF, 0, 1e-9, c.key);
        if (last) for (const l of STANDARD_LEADS) assert.ok(Math.abs(v[l] - last[l]) < most, `${c.key}: ${l} steps by ${(v[l] - last[l]).toFixed(3)} mV at ${t}`);
        last = v;
      }
    }
  }
});

test('switching a case on, off, and its rate leave what is already written as it was', () => {
  const at = [300, 520, 1010, 1333];
  for (const c of cases) for (const t of at) {
    const r = new EcgRhythm(rules, { nodes, bpm: 75 });
    const steps = [() => { r.setCase(c, t); r.setRate(c.bpm, t); }, () => r.setRate(Math.min(c.bpm + 10, 200), t + 2500), () => r.setCase(null, t + 5000)];
    for (const [k, step] of steps.entries()) {
      const now = t + k * 2500;
      r.ensure(now);
      const before = r.valuesAt(now), past = r.valuesAt(now - 200);
      step();
      const after = r.valuesAt(now), pastAfter = r.valuesAt(now - 200);
      for (const l of STANDARD_LEADS) { near(after[l], before[l], 0.006, `${c.key} step ${k}: ${l} jumps`); near(pastAfter[l], past[l], 1e-9, `${c.key} step ${k}: ${l} rewritten`); }
    }
  }
});

test('the rates: every regular case beats at the rate it is set to', () => {
  for (const key of ['normal', 'sinus_bradycardia', 'sinus_tachycardia', 'atrial_tachycardia', 'junctional_rhythm', 'avnrt', 'rbbb', 'lbbb', 'wpw', 'ventricular_tachycardia', 'hypertrophy_left']) {
    const r = rhythmOf(key);
    r.ensure(6000);
    for (const g of gaps(qrsTimes(r, 0, 6000))) near(g, 60000 / r.case.bpm, 0.01, key);
  }
});

test('AV blocks: a long PR in the first degree; Wenckebach grows and drops; Mobitz II drops without growing; the third has two rhythms', () => {
  const pr = (r) => r.beats.filter((b) => b.atMs > -1 && b.atMs < 12000 && b.ventricles).map((b) => b.qrsOnMs - (b.waves.P.mu - 2.5 * b.waves.P.sigma));
  const normal = pr(rhythmOf('normal'))[0];
  assert.ok(normal >= 120 && normal <= 200, `normal PR ${normal}`);
  const first = rhythmOf('av_block_1');
  first.ensure(12000);
  for (const v of pr(first)) assert.ok(v > 200, `first degree PR ${v}`);
  const dropped = (r) => r.beats.filter((b) => b.atMs > -1 && b.atMs < 12000);
  const m1 = rhythmOf('av_block_2_mobitz1');
  m1.ensure(12000);
  const cycle = dropped(m1).slice(0, 4);
  assert.deepEqual(cycle.map((b) => b.ventricles), [true, true, true, false]);
  assert.ok(cycle[0].avMs < cycle[1].avMs && cycle[1].avMs < cycle[2].avMs, 'the PR grows');
  const m2 = rhythmOf('av_block_2_mobitz2');
  m2.ensure(12000);
  assert.deepEqual(dropped(m2).slice(0, 3).map((b) => [b.ventricles, b.avMs]), [[true, 0], [true, 0], [false, 0]]);
  const m3 = rhythmOf('av_block_3');
  m3.ensure(12000);
  const p = gaps(pTimes(m3, 0, 10000)), q = gaps(qrsTimes(m3, 0, 10000));
  for (const g of p) near(g, 750, 0.01, 'P');
  for (const g of q) near(g, 60000 / 36, 0.01, 'QRS');
});

test('WPW: a short PR, a delta wave, a wide QRS; the P wave stays', () => {
  const beat = makeBeat(rules, { atMs: 0, origin: 'wpw', rrMs: 800 }, nodes), normal = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes);
  const foot = (w) => beat.waves[w].mu - 2.5 * beat.waves[w].sigma; // where a wave can be seen to start
  const pr = foot(DELTA_WAVE) - foot('P');
  assert.ok(pr < 120 && pr > 60, `PR ${pr}`);
  assert.ok(beat.qrsOffMs - beat.qrsOnMs >= 110);
  assert.ok(beat.amp.II[DELTA_WAVE] > 0.1 && normal.amp.II[DELTA_WAVE] === 0);
  assert.equal(beat.amp.II.P, normal.amp.II.P);
});

test('WPW: the ECG has its pathway where the heart shows it, on the left: the delta wave up in V1 and below, down in aVL', () => {
  assert.equal(PLACE_ANCHORS.accessory, 'lcx');
  const r = rhythmOf('wpw'), b = r.beats[r.indexAt(3000)];
  const delta = r.valuesAt(b.atMs + b.waves[DELTA_WAVE].mu); // before the R wave
  for (const l of ['V1', 'V2', 'II', 'III', 'aVF']) assert.ok(delta[l] > 0.05, `delta in ${l}: ${delta[l]}`);
  assert.ok(delta.aVL < 0, `delta in aVL: ${delta.aVL}`);
  const { V1 } = range(r, b.atMs, b.atMs + b.tEndMs);
  assert.ok(V1.max > -V1.min, 'R over S in V1');
  assert.ok(r.valuesAt(b.atMs + b.waves.T.mu).V1 < -0.1, 'T against the QRS in V1');
});

test('bundle branch blocks: a P wave and a wide QRS; the right one is upright late in V1, the left one negative in V1 and upright in V6', () => {
  const lead = (key) => { const r = rhythmOf(key); const b = r.beats[r.indexAt(0)]; return { b, v: range(r, b.atMs + b.qrsOnMs, b.atMs + b.qrsOffMs) }; };
  const right = lead('rbbb'), left = lead('lbbb');
  for (const { b } of [right, left]) { assert.ok(b.qrsOffMs - b.qrsOnMs >= 120); assert.ok(b.amp.II.P > 0.05); }
  assert.ok(right.v.V1.max > 0.4 && right.v.V6.min < -0.2, 'RBBB');
  assert.ok(left.v.V1.min < -0.8 && left.v.V1.max < 0.3 && left.v.V6.max > 0.6, 'LBBB');
});

test('flutter and fibrillation of the atria: no P wave, F waves 300 a minute, a regular and an irregular ventricle', () => {
  const flutter = rhythmOf('atrial_flutter'), fib = rhythmOf('atrial_fibrillation');
  for (const r of [flutter, fib]) { r.ensure(12000); assert.equal(pTimes(r, 0, 12000).length, 0); }
  for (const g of gaps(qrsTimes(flutter, 0, 12000))) near(g % 200, 0, 1e-6, 'the ventricles answer whole turns');
  const g = gaps(qrsTimes(fib, 0, 12000));
  assert.ok(Math.max(...g) / Math.min(...g) > 1.5, 'irregular');
  near(g.reduce((a, b) => a + b, 0) / g.length, 60000 / 90, 40, 'the mean rate');
  assert.equal(flutter.impulseAt(flutter.beats[flutter.indexAt(500)].atMs + 600).wave, 'F');
});

test('ventricular fibrillation and torsades: no beats at all, an ECG that never rests; torsades grows and shrinks', () => {
  for (const key of ['ventricular_fibrillation', 'torsades']) {
    const r = rhythmOf(key);
    assert.equal(r.beats.length, 0);
    const imp = r.impulseAt(500);
    assert.equal(imp.beat, null);
    assert.equal(imp.stage, 'fibrillation');
    const v = range(r, 0, 3000);
    assert.ok(v.II.max > 0.3 && v.II.min < -0.3, key);
  }
  const r = rhythmOf('torsades');
  const size = [];
  for (let t = 0; t < 4400; t += 275) size.push(range(r, t, t + 275).II.max);
  assert.ok(Math.max(...size) > 2 * Math.min(...size), `the envelope: ${size.map((s) => s.toFixed(2))}`);
});

test('extrasystoles: early, without a P wave from the ventricle, and a full compensatory pause after it', () => {
  for (const key of ['ventricular_extrasystole_left', 'ventricular_extrasystole_right', 'ventricular_bigeminy']) {
    const r = rhythmOf(key);
    r.ensure(12000);
    const list = r.beats.filter((b) => b.atMs > 0 && b.atMs < 11000);
    const k = list.findIndex((b, n) => n > 0 && b.origin.startsWith('ventricle'));
    const rr = 60000 / r.bpm;
    const before = list[k - 1], after = list.slice(k + 1).find((b) => b.ventricles);
    assert.ok(list[k].atMs - before.atMs < 0.75 * rr, 'early');
    near(after.atMs - before.atMs, 2 * rr, 0.01, `${key}: the pause`);
  }
  const a = rhythmOf('atrial_extrasystole');
  a.ensure(9000);
  assert.ok(a.beats.some((b) => b.origin === 'atrial' && b.atriaFromMs !== null));
});

test('hypertrophy: the voltage criteria are met in the hypertrophied side and in no other case with a narrow QRS', () => {
  const size = (key) => {
    const v = range(rhythmOf(key), 0, 60000 / rules.cases.get(key).bpm);
    return { sokolow: -v.V1.min + Math.max(v.V5.max, v.V6.max), right: v.V1.max + Math.max(-v.V5.min, -v.V6.min), v };
  };
  const normal = size('normal'), left = size('hypertrophy_left'), right = size('hypertrophy_right'), both = size('hypertrophy_both');
  assert.ok(normal.sokolow < 3.5 && normal.right < 1.05, `normal ${normal.sokolow} ${normal.right}`);
  assert.ok(left.sokolow >= 3.5, `Sokolow-Lyon ${left.sokolow}`);
  assert.ok(left.right < 1.05);
  assert.ok(right.right >= 1.05 && right.sokolow < 3.5, `right ${right.right} ${right.sokolow}`);
  assert.ok(right.v.V1.max > -right.v.V1.min, 'R over S in V1');
  assert.ok(right.v.I.max < -right.v.I.min, 'the axis to the right');
  // Both: each side by its own criterion, and together the large R and S of the middle leads (Katz-Wachtel)
  assert.ok(both.sokolow >= 3.5 && both.right >= 1.05, `both ${both.sokolow} ${both.right}`);
  const middle = (s) => Math.max(...['V2', 'V3', 'V4'].map((l) => s.v[l].max - s.v[l].min));
  assert.ok(middle(both) > 5 && [normal, left, right].every((s) => middle(s) < 5), `R + S ${middle(both)}`);
  assert.ok(left.v.V6.min < normal.v.V6.min, 'strain in V6');
  for (const key of ['hypertrophy_left', 'hypertrophy_right', 'hypertrophy_both']) assert.ok(rules.cases.get(key).cut, 'the walls are seen in the cut heart');
});

test('regionOfTap: nodes, parts of the conduction system, walls, arteries and vessels', () => {
  const origin = (hit) => regionOfTap(hit)?.origin;
  assert.equal(origin({ node: 'sa' }), 'sinus');
  assert.equal(origin({ node: 'av' }), 'junctional');
  assert.equal(origin({ mesh: 'cond_bundle_left_1' }), 'bundle_left');
  assert.equal(origin({ mesh: 'cond_purkinje_right' }), 'bundle_right');
  assert.equal(origin({ zone: 'RIGHT_VENTRICLE' }), 'ventricle_right');
  assert.equal(origin({ zone: 'LATERAL' }), 'ventricle_left');
  assert.equal(origin({ atrium: true }), 'atrial');
  assert.deepEqual(regionOfTap({ atrium: false }), { kind: 'vessel' });
  assert.deepEqual(regionOfTap({ artery: 'LAD' }), { kind: 'artery', code: 'LAD' });
  assert.equal(regionOfTap(null), null);
  for (const hit of [{ node: 'sa' }, { node: 'atria' }, { node: 'av' }, { mesh: 'cond_bundle_left' }, { mesh: 'cond_bundle_right' }, { zone: 'ANTERIOR' }, { zone: 'RIGHT_VENTRICLE' }]) {
    assert.ok(rules.origins.get(origin(hit))?.place, JSON.stringify(hit));
  }
});

test('a tap: one beat of that place, soon, in every place and at every moment of the beat', () => {
  for (const o of [...rules.origins.values()].filter((x) => x.place)) {
    for (let t = 1600; t < 2400; t += 50) {
      const r = new EcgRhythm(rules, { nodes, bpm: 75 });
      r.ensure(t);
      const beat = r.play(o.key, t);
      assert.ok(beat, `${o.key} at ${t}`);
      assert.equal(beat.origin, o.key);
      assert.ok(beat.atMs >= t && beat.atMs - t < 450, `${o.key} at ${t} waits ${beat.atMs - t} ms`);
      r.ensure(t + 4000);
      const q = gaps(qrsTimes(r, t - 800, t + 4000));
      assert.ok(Math.min(...q) > 230, `${o.key} at ${t}: QRS ${Math.min(...q)} ms apart`);
      assert.ok(Math.max(...q) < 1750, `${o.key} at ${t}: a gap of ${Math.max(...q)} ms`);
    }
  }
});

test('a tap in a case is played or refused with the reason; the case goes on after it', () => {
  for (const c of cases) for (const origin of ['sinus', 'atrial', 'junctional', 'ventricle_left']) {
    const r = rhythmOf(c.key);
    r.ensure(2000);
    const why = r.tapRefusal(origin);
    const beat = r.play(origin, 2000);
    assert.equal(!!beat, !why, `${c.key} ${origin}: ${why}`);
    if (c.ventricles) assert.equal(why, 'ventricles');
    else if (c.atria && ['sinus', 'atrial'].includes(origin)) assert.equal(why, 'atria');
    else if (!c.taps) assert.equal(why, 'case');
    r.ensure(8000);
    if (beat) assert.ok(r.beats.some((b) => b.atMs > beat.atMs + 1 && b.own?.kase === r.case), `${c.key} stops after ${origin}`);
  }
});

test('"continuous": the place keeps firing at the rate that is set', () => {
  for (const o of [...rules.origins.values()].filter((x) => x.place)) {
    const r = new EcgRhythm(rules, { nodes, bpm: 80 });
    r.setCase(focusCase(o.key), 1000);
    r.ensure(9000);
    const list = r.beats.filter((b) => b.atMs > 2000 && b.atMs < 9000);
    assert.ok(list.length > 5 && list.every((b) => b.origin === o.key), o.key);
    for (const g of gaps(list.map((b) => b.atMs))) near(g, 750, 1e-6, o.key);
  }
});

test('a tap on an artery: ST moves in the leads of its zone only for a while and comes back to the line it was on', () => {
  const r = new EcgRhythm(rules, { nodes, bpm: 75 });
  const plain = new EcgRhythm(rules, { nodes, bpm: 75 });
  assert.equal(r.addIschaemia([], 1000), false);
  assert.ok(r.addIschaemia(zonesOf('LAD'), 1000));
  r.ensure(16000);
  plain.ensure(16000);
  const st = (rhythm, t, lead) => { const b = rhythm.beats[rhythm.indexAt(t)]; return leadsFrom(Object.fromEntries(INDEPENDENT_LEADS.map((l) => [l, b.amp[l].ST])))[lead]; };
  assert.ok(st(r, 5000, 'V3') - st(plain, 5000, 'V3') > 0.1, 'ST up in V3');
  assert.ok(st(r, 5000, 'III') < st(plain, 5000, 'III'), 'the mirror in III');
  for (const l of STANDARD_LEADS) { near(st(r, 900, l), st(plain, 900, l), 1e-9, 'before'); near(st(r, 13000, l), st(plain, 13000, l), 1e-9, 'after'); }
  r.reset(0);
  assert.equal(r.ischaemias.length, 0);
});

test('another case ends a short ischaemia: its beats are those of a heart with its blood', () => {
  const r = new EcgRhythm(rules, { nodes, bpm: 75 });
  assert.ok(r.addIschaemia(zonesOf('LAD'), 1000));
  r.ensure(3000);
  r.setCase(null, 3000);
  r.ensure(8000);
  const plain = new EcgRhythm(rules, { nodes, bpm: 75 });
  const now = r.indexAt(3000);
  assert.ok(Math.abs(r.beats[now].amp.V2.ST - plain.beats[0].amp.V2.ST) > 0.05, 'the beat in progress ends as it began');
  for (const b of r.beats.slice(now + 1)) near(b.amp.V2.ST, plain.beats[0].amp.V2.ST, 1e-9, String(b.atMs));
});

test('the heart: in sinus rhythm the atria and the ventricles show the moment they always did', () => {
  for (const bpm of [40, 75, 180]) {
    const r = new EcgRhythm(rules, { nodes, bpm });
    r.ensure(5000);
    for (let t = 2000; t < 4000; t += 13) {
      const imp = r.impulseAt(t), at = r.heartAt(t);
      near(at.atria[0].ms, imp.heartMs, 1e-6);
      near(at.ventricles[0].ms, imp.heartMs, 1e-6);
      const now = [at.ventricles[0], at.ventricles[1]].map(clipMoment).filter((x) => x !== null);
      assert.equal(now.length, 1, `one beat moves the ventricles at ${t}, ${bpm}/min`);
      near(now[0], beatClipPosition(imp.heartMs, 60000 / bpm), 1e-6);
    }
  }
});

test('the heart: blocked atria, an accessory pathway and fibrillation each move their own chambers', () => {
  const block = rhythmOf('av_block_3');
  block.ensure(6000);
  let apart = 0;
  for (let t = 0; t < 5000; t += 20) { const at = block.heartAt(t); if (at.ventricles.length && Math.abs(at.atria[0].ms - at.ventricles[0].ms) > 50) apart++; }
  assert.ok(apart > 150, 'the ventricles run by themselves');
  const vf = rhythmOf('ventricular_fibrillation').heartAt(1000);
  assert.ok(vf.atriaQuiver > 0 && vf.ventriclesQuiver > 0 && !vf.ventricles.length);
  const af = rhythmOf('atrial_fibrillation').heartAt(1000);
  assert.ok(af.atriaQuiver > 0 && af.ventriclesQuiver === null && !af.atria.length && af.ventricles.length);
  for (const kind of ['flutter', 'fibrillation']) for (let t = 0; t < 2000; t += 7) { const q = quiver(kind, t); assert.ok(q >= 0 && q <= 0.5); }
  const wpw = makeBeat(rules, { atMs: 0, origin: 'wpw', rrMs: 800 }, nodes);
  assert.ok(heartTime(wpw, 200) > 200, 'the ventricles are ahead of a sinus beat');
  // Past the AV node the point runs on without a jump: fast where the muscle is reached early, slowly in a block
  for (const [beat, most] of [[wpw, 16], [makeBeat(rules, { atMs: 0, rrMs: 800, avMs: 160 }, nodes), 1.01]]) {
    for (let u = 1, last = heartTime(beat, 0); u < 800; u++) { const h = heartTime(beat, u); assert.ok(h > last && h - last < most, `the point jumps at ${u}`); last = h; }
  }
});

test('the point of a beat that is blocked fades at the AV node', () => {
  const timing = makeBeat(rules, { atMs: 0, rrMs: 800 }, nodes).timing;
  const av = nodes.find((n) => n.key === 'av');
  assert.equal(markerAt(nodes, av.arrivalMs - 5, timing, false).strength, 1);
  const m = markerAt(nodes, av.arrivalMs + 125, timing, false);
  assert.equal(m.key, 'av');
  near(m.strength, 0.5, 1e-9);
  assert.equal(markerAt(nodes, av.arrivalMs + 300, timing, false).key, 'diastole');
});

test('heart.hypertrophy.json: each side thickens its own wall by 2 to 6 mm, and a point far from the muscle stays', () => {
  const h = parseHypertrophy(read('../heart.hypertrophy.json'));
  assert.ok(h);
  assert.equal(parseHypertrophy('{bad'), null);
  assert.equal(parseHypertrophy({ version: 1, places: [] }), null);
  const size = (list, i) => Math.hypot(list[i], list[i + 1], list[i + 2]);
  for (const [side, min, max] of [['left', 4, 6.5], ['right', 2.5, 5]]) {
    let most = 0;
    for (let i = 0; i < h.positions.length; i += 3) most = Math.max(most, size(h[side], i) * 1000);
    assert.ok(most >= min && most <= max, `${side}: ${most} mm`);
  }
  const shift = wallShift(h, Float32Array.from([...h.positions.slice(0, 300), 1, 1, 1]));
  assert.equal(size(shift.left, 300), 0);
  let off = 0;
  for (let i = 0; i < 300; i += 3) off = Math.max(off, Math.hypot(...[0, 1, 2].map((c) => shift.left[i + c] - h.left[i + c])));
  assert.ok(off < 0.0015, `a place of the file moves as the file says: ${off * 1000} mm off`);
});

const anchors = parseAnatomyAnchors(read('../heart.anatomy.json'));
const placeOf = (origin) => (PLACE_ANCHORS[origin] ? anchors.get(PLACE_ANCHORS[origin]).position : nodes.find((n) => n.key === { sinus: 'sa', junctional: 'av' }[origin])?.anchor ?? null);

test('every place a case starts a beat from has its pin on the heart', () => {
  for (const pin of Object.values(PLACE_ANCHORS)) assert.ok(anchors.get(pin), pin);
});

test('waveSource: the wave starts where the beat is born, and on the conduction system where it takes over', () => {
  const at = (key, tMs) => { const r = rhythmOf(key); return r.heartAt(r.beats[r.indexAt(1)].atMs + tMs); };
  const key = (name, chamber) => { const e = at(name, 260)[chamber][0]; return e ? waveSource(rules, e, chamber).key : null; };
  assert.deepEqual([key('normal', 'atria'), key('normal', 'ventricles')], ['sa', 'purkinje']);
  assert.deepEqual([key('rbbb', 'ventricles'), key('lbbb', 'ventricles'), key('wpw', 'ventricles')], ['left', 'right', 'accessory']);
  assert.equal(key('atrial_tachycardia', 'atria'), 'here');
  assert.equal(key('junctional_rhythm', 'atria'), 'av');
  assert.deepEqual([key('ventricular_tachycardia', 'atria'), key('ventricular_tachycardia', 'ventricles')], [null, 'here']);
  const r = new EcgRhythm(rules, { nodes, bpm: 75 });
  const beat = r.play('ventricle_left', 1300, [1, 2, 3]);
  const s = waveSource(rules, r.heartAt(beat.atMs + 40).ventricles[0], 'ventricles');
  assert.deepEqual([s.place, s.ms], [[1, 2, 3], 40]);
  r.setChanges([], beat.atMs - 1);
  assert.deepEqual(r.beats.find((b) => b.origin === 'ventricle_left').own.place, [1, 2, 3], 'made again, a beat keeps its place');
});

test('pointOf: a ring at the place of birth, the point there through the QRS, from an atrium on to the AV node', () => {
  const r = new EcgRhythm(rules, { nodes, bpm: 75 });
  const place = [0.04, -0.01, 0.01];
  const beat = r.play('ventricle_right', 1300, place);
  const at = (ms) => pointOf(nodes, r.impulseAt(beat.atMs + ms), placeOf);
  assert.deepEqual([at(10).marker.position, at(10).ring.position], [place, place]);
  assert.ok(at(100).ring.grow > at(10).ring.grow);
  assert.equal(at(RING_MS + 1).ring, null);
  const slow = new EcgRhythm(rules, { nodes, bpm: 45 }); // the place fires alone: no sinus beat takes the point away
  slow.setCase(focusCase('ventricle_right', place), 1000);
  const late = slow.beats.find((b) => b.own?.kase === slow.case);
  const fading = [late.qrsOffMs + 5, late.waves.T.mu, late.tEndMs - 10].map((ms) => pointOf(nodes, slow.impulseAt(late.atMs + ms), placeOf).marker.strength);
  assert.ok(fading[0] > 0.9 && fading[0] > fading[1] && fading[1] > fading[2] && fading[2] < 0.1, `${fading}`);
  const s = new EcgRhythm(rules, { nodes, bpm: 75 });
  const early = s.play('atrial', 1300, place);
  const av = nodes.find((n) => n.key === 'av');
  const path = [0, 20, 40, 60].map((ms) => pointOf(nodes, s.impulseAt(early.atMs + ms), placeOf).marker.position);
  const gap = (p) => Math.hypot(...p.map((v, c) => v - av.anchor[c]));
  assert.deepEqual(path[0], place);
  for (let k = 1; k < path.length; k++) assert.ok(gap(path[k]) <= gap(path[k - 1]));
  const sinus = pointOf(nodes, new EcgRhythm(rules, { nodes, bpm: 75 }).impulseAt(50), placeOf);
  assert.equal(sinus.ring, null);
  assert.equal(pointOf(nodes, rhythmOf('ventricular_fibrillation').impulseAt(500), placeOf).marker, null);
});

test('heartWeights: sinus rhythm gives the clip as it is, fibrillation a tremble', () => {
  const clip = (u) => [Math.max(0, Math.sin(u * 9)), Math.sin(u * 3) ** 2, u, 1 - u];
  const r = new EcgRhythm(rules, { nodes, bpm: 75 });
  r.ensure(3000);
  for (let t = 900; t < 1700; t += 31) {
    const u = beatClipPosition(r.impulseAt(t).heartMs, 800);
    heartWeights(r.heartAt(t), clip).forEach((w, k) => near(w, clip(u)[k], 1e-6, `shape ${k} at ${t}`));
  }
  const vf = heartWeights(rhythmOf('ventricular_fibrillation').heartAt(777), clip);
  assert.ok(vf[0] > 0 && vf[0] < 0.5 && vf[1] > 0 && vf[1] < 0.5 && vf[2] === 0 && vf[3] === 0);
  for (const kind of ['flutter', 'fibrillation']) {
    let lit = 0;
    for (let t = 0; t < 1000; t += 10) { const v = quiverWave(kind, t, 40, 0.01, 0.02, 0.03); assert.ok(v >= 0 && v <= 1); lit += v; }
    assert.ok(lit > 5 && lit < 80, `${kind}: ${lit}`);
  }
});

test('a wall that grows: seams stay shut, a strand moves without a jump', () => {
  const quad = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0]);
  const joined = joinedPoints(quad);
  assert.deepEqual([...joined], [0, 1, 2, 2, 4, 0]);
  const up = facingOf(quad, [0, 1, 2, 3, 4, 5], joined);
  assert.deepEqual([...up.slice(0, 3)], [0, 0, 1]);
  const values = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]);
  smoothOver(values, [0, 1, 2, 3, 4, 5], joined, 50);
  assert.deepEqual([...values.slice(0, 3)], [...values.slice(15, 18)], 'both sides of a seam go together');
  assert.ok(Math.abs(values[0] - values[3]) < 0.01 && values[0] > 0 && values[0] < 1);
});
