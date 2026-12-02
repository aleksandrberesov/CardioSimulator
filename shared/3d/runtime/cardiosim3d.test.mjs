// Tests for cardiosim3d.js against shared/3d/heart.glb and its sidecar JSON files:
//   node --test shared/3d/runtime/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ANATOMY_BY_KEY,
  ANATOMY_GROUPS,
  CONDUCTION_STAGES,
  SurfaceMesh,
  WAVEFRONT_SCHEMES,
  buildEcgTiming,
  buildStreamlines,
  classifyMesh,
  ecgSampleAt,
  isAnatomySkinShown,
  normalizeConductionNodes,
  parseAnatomyAnchors,
  phaseCaptionForKey,
  resolveViewState,
  sampleConduction,
  sampleWavefrontScheme,
  solveEikonal,
  wavefrontIntensity,
} from './cardiosim3d.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
function readGlb(path) {
  const buf = readFileSync(path);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF');
  let off = 12, js = null, bin = null;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off);
    const kind = buf.subarray(off + 4, off + 8).toString('ascii');
    off += 8;
    if (kind === 'JSON') js = JSON.parse(buf.subarray(off, off + len).toString('utf8'));
    else if (kind === 'BIN\0') bin = buf.subarray(off, off + len);
    off += len;
  }
  return { js, bin };
}

const { js: glb, bin: glbBin } = readGlb(here('../heart.glb'));
const anatomyRaw = readFileSync(here('../heart.anatomy.json'), 'utf8');
const conductionRaw = readFileSync(here('../heart.conduction.json'), 'utf8');
const hotspotsRaw = readFileSync(here('../heart.hotspots.json'), 'utf8');
const near = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

// ----------------------------------------------------------------------------- mesh classification

test('classifyMesh matches every mesh in shared/3d/heart.glb', () => {
  const roles = Object.fromEntries(glb.meshes.map((m) => [m.name, classifyMesh(m.name)]));
  assert.equal(roles.hear, 'outer');
  assert.equal(roles.heart_half, 'cutaway');
  assert.equal(roles.Human_Silhouette, 'silhouette');
  assert.equal(roles.ECG_Leads_System, 'leads');
  assert.equal(roles.ECG_Leads_Text, 'leads');
});

test('classifyMesh also handles asset-spec-3d-heart.md §4.1 prefix names', () => {
  assert.equal(classifyMesh('heart_real_myocardium'), 'outer');
  assert.equal(classifyMesh('heart_edu_myocardium'), 'cutaway');
  assert.equal(classifyMesh('coro_LAD_prox'), 'coronary');
  assert.equal(classifyMesh('cond_purkinje'), 'conduction');
  assert.equal(classifyMesh('leads_V1_V6'), 'leads');
  assert.equal(classifyMesh('scaffold_body'), 'silhouette');
});

// ----------------------------------------------------------------------------- anatomy sidecar

test('parseAnatomyAnchors reads all 14 pins in heart.anatomy.json and matches catalog', () => {
  const anchors = parseAnatomyAnchors(anatomyRaw);
  assert.equal(anchors.size, 14);
  for (const [key, anchor] of anchors.entries()) {
    assert.ok(ANATOMY_BY_KEY.has(key), `anchor ${key} missing from ANATOMY_BY_KEY`);
    assert.ok(['whole', 'cutaway', 'both'].includes(anchor.skin));
    assert.equal(anchor.position.length, 3);
  }
  assert.equal(ANATOMY_GROUPS.length, 7);
  assert.equal(isAnatomySkinShown('both', false), true);
  assert.equal(isAnatomySkinShown('both', true), true);
  assert.equal(isAnatomySkinShown('whole', false), true);
  assert.equal(isAnatomySkinShown('whole', true), false);
  assert.equal(isAnatomySkinShown('cutaway', false), false);
  assert.equal(isAnatomySkinShown('cutaway', true), true);
});

test('parseAnatomyAnchors tolerates malformed JSON and skips invalid entries', () => {
  assert.equal(parseAnatomyAnchors('{bad json').size, 0);
  const parsed = parseAnatomyAnchors({
    anchors: [
      { key: 'aorta', position: [0, 0.03, 0], skin: 'both' },
      { key: 'aorta', position: [9, 9, 9], skin: 'whole' }, // duplicate ignored (first wins)
      { key: '', position: [0, 0, 0] },
      { key: 'bad_pos', position: [0, 1] },
    ],
  });
  assert.equal(parsed.size, 1);
  assert.deepEqual(parsed.get('aorta').position, [0, 0.03, 0]);
});

// ----------------------------------------------------------------------------- conduction & ECG

test('normalizeConductionNodes parses heart.conduction.json into 7 ordered stages', () => {
  const nodes = normalizeConductionNodes(conductionRaw);
  assert.equal(nodes.length, CONDUCTION_STAGES.length);
  assert.deepEqual(nodes.map((n) => n.key), ['sa', 'atria', 'av', 'his', 'bundles', 'purkinje', 'apex']);
  for (let i = 1; i < nodes.length; i++) {
    assert.ok(nodes[i].arrivalMs > nodes[i - 1].arrivalMs);
  }
  assert.match(phaseCaptionForKey('av', 'en'), /PR segment/);
  assert.match(phaseCaptionForKey('av', 'ru'), /Сегмент PR/);
});

test('sampleConduction interpolates along pathway and returns null after apex', () => {
  const nodes = normalizeConductionNodes(conductionRaw);
  const s0 = sampleConduction(nodes, 0);
  assert.equal(s0.key, 'sa');
  assert.deepEqual(s0.position, nodes[0].anchor);

  const mid = sampleConduction(nodes, 30); // halfway between sa (0) and atria (60)
  assert.equal(mid.key, 'atria');
  near(mid.position[0], (nodes[0].anchor[0] + nodes[1].anchor[0]) / 2);

  assert.equal(sampleConduction(nodes, 245), null);
  assert.equal(sampleConduction(nodes, 400), null);
});

test('buildEcgTiming anchors R peak to apex and ecgSampleAt is strictly periodic', () => {
  const nodes = normalizeConductionNodes(conductionRaw);
  const k75 = buildEcgTiming(75, nodes);
  const k150 = buildEcgTiming(150, nodes);
  near(k75.cycleMs, 800);
  near(k150.cycleMs, 400);
  // R peak aligns with apex (245 ms) regardless of BPM
  near(k75.rMu, 245, 5);
  near(k150.rMu, 245, 5);
  // QT shortens at higher rate (Fridericia)
  assert.ok(k150.tEndMs < k75.tEndMs);
  // Periodic over cycleMs
  near(ecgSampleAt(123, k75), ecgSampleAt(123 + k75.cycleMs, k75), 1e-4);
  // R peak near 1 mV
  assert.ok(ecgSampleAt(k75.rMu, k75) > 0.85);
});

test('hotspots sidecar parses cleanly as an array', () => {
  assert.ok(Array.isArray(JSON.parse(hotspotsRaw)));
});

// ----------------------------------------------------------------------------- resolveViewState

test('resolveViewState handles authored cutaway, fallback clip, scaffold, infarct and wavefront', () => {
  const fullCaps = { hasAuthoredCutaway: true, hasScaffold: true, hasInfarct: true, hasConduction: true };
  const sWhole = resolveViewState(fullCaps, { mode: 'anatomy', cutaway: false, leadsScheme: false });
  assert.equal(sWhole.showOuterSkin, true);
  assert.equal(sWhole.showCutawaySkin, false);
  assert.equal(sWhole.useRuntimeClip, false);

  const sCut = resolveViewState(fullCaps, { mode: 'conduction', cutaway: true, wavefront: true, bpm: 240 });
  assert.equal(sCut.showOuterSkin, false);
  assert.equal(sCut.showCutawaySkin, true);
  assert.equal(sCut.useRuntimeClip, false);
  assert.equal(sCut.wavefront, true);
  assert.equal(sCut.bpm, 180);

  const plainCaps = { hasAuthoredCutaway: false, hasScaffold: false, hasInfarct: false, hasConduction: false };
  const sFallback = resolveViewState(plainCaps, { cutaway: true, leadsScheme: true, infarct: 0.8, wavefront: true });
  assert.equal(sFallback.useRuntimeClip, true);
  assert.equal(sFallback.showCutawaySkin, false);
  assert.equal(sFallback.leadsScheme, false);
  assert.equal(sFallback.infarct, 0);
  assert.equal(sFallback.wavefront, false);
});

// ----------------------------------------------------------------------------- SurfaceMesh & EikonalSolver

test('SurfaceMesh.weld + solveEikonal propagate geodesically and route around blocked scar', () => {
  // 5x5 grid in XY plane, side 4 units, speed = 1 unit/ms
  const N = 5;
  const rawPos = [];
  const rawIdx = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) rawPos.push(x, y, 0);
  }
  for (let y = 0; y < N - 1; y++) {
    for (let x = 0; x < N - 1; x++) {
      const a = y * N + x, b = a + 1, c = a + N, d = c + 1;
      rawIdx.push(a, b, d, a, d, c);
    }
  }
  const { mesh } = SurfaceMesh.weld(Float32Array.from(rawPos), Int32Array.from(rawIdx), 1e-4);
  assert.equal(mesh.vertexCount, 25);

  const tFree = solveEikonal(mesh, [{ vertexIndex: 0, timeOffsetMs: 0 }], { defaultSpeed: 1 });
  near(tFree[0], 0);
  near(tFree[4], 4, 1e-3);
  // Diagonal corner (4,4) should be closer to analytic sqrt(32) ≈ 5.657 than Dijkstra's 4*sqrt(2) or 8
  assert.ok(tFree[24] > 5.5 && tFree[24] < 6.0, `diagonal time ${tFree[24]}`);

  // Block the middle wall x=2, y=0..3 so wave must detour around y=4
  const blocked = new Uint8Array(mesh.vertexCount);
  for (let y = 0; y <= 3; y++) blocked[y * N + 2] = 1;
  const tBlocked = solveEikonal(mesh, [{ vertexIndex: 0, timeOffsetMs: 0 }], { defaultSpeed: 1, blocked });
  assert.equal(tBlocked[2], Infinity);
  assert.ok(Number.isFinite(tBlocked[4]) && tBlocked[4] > tFree[4] + 3, `detour ${tBlocked[4]} vs ${tFree[4]}`);

  const grad = mesh.computeVertexGradient(tFree);
  const lines = buildStreamlines(mesh, tFree, grad, 4);
  assert.ok(lines.positions.length > 0);
});

test('wavefrontIntensity and sampleWavefrontScheme cover all schemes', () => {
  near(wavefrontIntensity(-5), 0);
  near(wavefrontIntensity(5), 0.5);
  near(wavefrontIntensity(100), 1);
  near(wavefrontIntensity(260), 0.5);
  near(wavefrontIntensity(400), 0);
  for (const id of Object.keys(WAVEFRONT_SCHEMES)) {
    const c0 = sampleWavefrontScheme(id, 0);
    const c1 = sampleWavefrontScheme(id, 1);
    assert.equal(c0.length, 3);
    assert.notDeepEqual(c0, c1);
  }
});

test('real heart_half mesh from heart.glb welds and solves eikonal wavefront quickly', () => {
  const halfMesh = glb.meshes.find((m) => m.name === 'heart_half');
  const prim = halfMesh.primitives[0];
  const readAccessor = (idx) => {
    const acc = glb.accessors[idx];
    const bv = glb.bufferViews[acc.bufferView];
    const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3 }[acc.type];
    const count = acc.count * comps;
    const slice = glbBin.subarray(off, off + count * (acc.componentType === 5123 ? 2 : 4));
    if (acc.componentType === 5126) return new Float32Array(slice.buffer, slice.byteOffset, count);
    if (acc.componentType === 5125) return new Uint32Array(slice.buffer, slice.byteOffset, count);
    if (acc.componentType === 5123) return new Uint16Array(slice.buffer, slice.byteOffset, count);
    throw new Error(`unexpected componentType ${acc.componentType}`);
  };
  const pos = readAccessor(prim.attributes.POSITION);
  const idx = readAccessor(prim.indices);
  const t0 = performance.now();
  const { mesh } = SurfaceMesh.weld(pos, idx, 1e-5);
  const times = solveEikonal(mesh, [{ vertexIndex: 0, timeOffsetMs: 0 }], { defaultSpeed: 0.0011 });
  const elapsed = performance.now() - t0;
  let reached = 0;
  for (let i = 0; i < times.length; i++) if (Number.isFinite(times[i])) reached++;
  assert.ok(reached > mesh.vertexCount * 0.8, `reached ${reached}/${mesh.vertexCount}`);
  assert.ok(elapsed < 2000, `eikonal solve took ${elapsed.toFixed(0)}ms`);
});
