// Tests of the heart sounds (cardiosim-sound.js) against heart.ecg.json: plan 2026-12-3d-window-ecg-and-orchestra §8, O3.
//
// runtime/sound.reference.json is what the C# mirror must agree with; write it again after a deliberate change with
//   CARDIOSIM_WRITE_SOUND_REFERENCE=1 node --test shared/3d/runtime/cardiosim-sound.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeConductionNodes } from './cardiosim3d.js';
import { EcgRhythm, parseEcgRules } from './cardiosim-ecg.js';
import { HeartSoundSynth, heartSoundTrack, murmurLevel, parseSounds } from './cardiosim-sound.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const rules = parseEcgRules(readFileSync(here('../heart.ecg.json'), 'utf8'));
const nodes = normalizeConductionNodes(readFileSync(here('../heart.conduction.json'), 'utf8'));
const sounds = parseSounds(rules.sounds);
const near = (a, b, eps, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} != ${b}`);

function rhythmOf(key = 'normal', untilMs = 9000) {
  const r = new EcgRhythm(rules, { nodes, bpm: 75, historyMs: 4000 });
  r.case = rules.cases.get(key);
  r.bpm = r.case.bpm;
  r.reset(0);
  r.ensure(untilMs);
  return r;
}
const rms = (list) => Math.sqrt(list.reduce((s, v) => s + v * v, 0) / list.length);
/** The sound of a stretch of a case, in one block. */
function soundOf({ key = 'normal', murmur = 'none', fromMs = 0, ms = 1600, speed = 1, rate = 8000 }) {
  const track = heartSoundTrack(rhythmOf(key), sounds, fromMs - 300, fromMs + ms);
  const synth = new HeartSoundSynth(sounds, rate);
  synth.setMurmur(murmur);
  return { track, out: synth.render(new Float32Array(Math.round((ms / speed / 1000) * rate)), track, fromMs, speed), rate };
}

test('the sounds of heart.ecg.json: both tones and the murmurs, named in both languages, "tones only" first', () => {
  assert.ok(sounds);
  assert.equal(sounds.murmurs[0].key, 'none');
  assert.equal(sounds.murmurs[0].phase, null);
  assert.ok(sounds.murmurs.length >= 5);
  for (const m of sounds.murmurs) { assert.match(m.nameRu, /[а-яё]/i); assert.doesNotMatch(m.nameEn, /[а-яё]/i); }
  for (const phase of ['systole', 'diastole']) assert.ok(sounds.murmurs.some((m) => m.phase === phase));
});

test('parseSounds: null without tones; a murmur that cannot be read is left out', () => {
  assert.equal(parseSounds(null), null);
  assert.equal(parseSounds({ tone1: { hz: [50, 80], durMs: 100 } }), null);
  const s = parseSounds({ tone1: { hz: [50, 80], durMs: 100 }, tone2: { hz: [70, 110], durMs: 70 },
    murmurs: [{ key: 'a', phase: 'never' }, { key: 'b', phase: 'systole', band: [300, 200] }, { key: 'c', phase: 'systole', band: [100, 200] }, { key: 'c' }] });
  assert.deepEqual(s.murmurs.map((m) => m.key), ['c']);
});

test('the first tone comes with the contraction of the ventricles, the second at the end of the T wave', () => {
  const r = rhythmOf();
  const track = heartSoundTrack(r, sounds, 0, 3000);
  const beat = r.beats[r.indexAt(10)];
  const b = track.find((x) => x.s1 > beat.atMs);
  assert.ok(b.s1 > beat.atMs + beat.qrsOnMs && b.s1 < beat.atMs + beat.qrsOffMs + 20);
  near(b.s2, beat.atMs + beat.tEndMs, 30);
  near(b.next - b.s1, 800, 1e-6);
  assert.ok(b.s2 - b.s1 < b.next - b.s2, 'at rest diastole is longer than systole');
});

test('every case: the tones follow the ventricles; in fibrillation there are none', () => {
  for (const key of rules.cases.keys()) {
    const track = heartSoundTrack(rhythmOf(key), sounds, 0, 8000);
    if (rules.cases.get(key).ventricles) { assert.equal(track.length, 0, key); continue; }
    assert.ok(track.length > 3, key);
    for (let k = 1; k < track.length; k++) {
      assert.ok(track[k].s1 > track[k - 1].s1, key);
      if (track[k - 1].s2 !== null) assert.ok(track[k - 1].s2 > track[k - 1].s1 && track[k - 1].s2 < track[k].s1, key);
    }
  }
});

test('a murmur sounds in its own phase only', () => {
  const track = heartSoundTrack(rhythmOf(), sounds, 0, 4000);
  const b = track[1];
  for (const m of sounds.murmurs.filter((x) => x.phase)) {
    let inside = 0, outside = 0;
    for (let t = b.s1; t < b.next; t += 2) {
      const v = murmurLevel(track, m, t);
      assert.ok(v >= 0 && v <= 1);
      if ((t < b.s2) === (m.phase === 'systole')) inside = Math.max(inside, v); else outside = Math.max(outside, v);
    }
    assert.ok(inside > 0.7, `${m.key}: ${inside}`);
    assert.equal(outside, 0, m.key);
  }
});

test('the sound: tones stand out of silence, a murmur is heard between them, nothing clips', () => {
  const plain = soundOf({});
  const at = (s, a, b) => s.out.subarray(Math.round((a / 1000) * s.rate), Math.round((b / 1000) * s.rate));
  const b = plain.track.find((x) => x.s1 > 100);
  assert.ok(rms(at(plain, b.s1, b.s1 + 80)) > 0.12);
  assert.ok(rms(at(plain, b.s2, b.s2 + 60)) > 0.1);
  assert.equal(rms(at(plain, b.s1 + 130, b.s2 - 5)), 0, 'silence between the tones');
  for (const m of sounds.murmurs.filter((x) => x.phase)) {
    const s = soundOf({ murmur: m.key });
    const [from, to] = m.phase === 'systole' ? [b.s1 + 120, b.s2 - 20] : [b.s2 + 90, b.next - 20];
    const loud = rms(at(s, from, to));
    assert.ok(loud > 0.02 && loud < 0.3, `${m.key}: ${loud}`);
    assert.ok(s.out.every((v) => Math.abs(v) < 0.99), `${m.key} clips`);
  }
});

test('slow motion: the tones come as the heart does, their pitch stays', () => {
  const crossings = (list) => list.reduce((n, v, i) => n + (i && v > 0 !== list[i - 1] > 0 ? 1 : 0), 0);
  const full = soundOf({ ms: 800 }), half = soundOf({ ms: 800, speed: 0.5 });
  assert.equal(half.out.length, 2 * full.out.length);
  const b = full.track.find((x) => x.s1 > 100);
  const cut = (s, speed) => { const from = Math.ceil((b.s1 / speed / 1000) * s.rate); return s.out.slice(from, from + Math.round(0.1 * s.rate)); };
  near(crossings(cut(full, 1)), crossings(cut(half, 0.5)), 1);
});

test('blocks join up: a stretch in pieces is the stretch in one', () => {
  const track = heartSoundTrack(rhythmOf(), sounds, -300, 1600);
  const one = new HeartSoundSynth(sounds, 8000), many = new HeartSoundSynth(sounds, 8000);
  one.setMurmur('mitral_regurgitation');
  many.setMurmur('mitral_regurgitation');
  const whole = one.render(new Float32Array(8000), track, 0);
  for (let n = 0; n < 8000; n += 400) {
    const part = many.render(new Float32Array(400), track, n / 8);
    for (let k = 0; k < 400; k++) near(part[k], whole[n + k], 1e-5, `sample ${n + k}`);
  }
});

test('sound.reference.json is what the synth gives now: the C# mirror is checked against it', () => {
  const path = here('./sound.reference.json');
  const round = (v) => Math.round(v * 1e5) / 1e5 || 0;
  const cases = [['normal', 'none', 1], ['normal', 'aortic_stenosis', 0.5], ['atrial_fibrillation', 'mitral_stenosis', 1], ['ventricular_tachycardia', 'mitral_regurgitation', 1],
    ['av_block_3', 'aortic_regurgitation', 0.25]].map(([key, murmur, speed]) => {
    const s = soundOf({ key, murmur, speed, fromMs: 1000, ms: 600 * speed, rate: 4000 });
    return { case: key, murmur, speed, fromMs: 1000, rate: 4000, track: s.track.map((b) => [b.s1, b.s2, b.next].map((v) => (v === null ? null : round(v)))), samples: [...s.out].map(round) };
  });
  const text = `${JSON.stringify({ about: 'Written by cardiosim-sound.test.mjs: what the heart sound synth gives for each case (the case is reset at 0 with 4000 ms of history and filled to 9000 ms; the track is that of fromMs - 300 to the end). The C# mirror must agree within 1e-4. Do not edit by hand.', cases })}\n`;
  if (process.env.CARDIOSIM_WRITE_SOUND_REFERENCE === '1') writeFileSync(path, text, 'utf8');
  assert.ok(existsSync(path), 'sound.reference.json is missing: write it (see the top of this file)');
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(saved.cases.length, cases.length);
  for (const [k, c] of cases.entries()) {
    assert.deepEqual(saved.cases[k].track, c.track);
    for (const [n, v] of c.samples.entries()) near(saved.cases[k].samples[n], v, 2e-5, `${c.case}, sample ${n}`);
  }
});
