// Tests for cardiosim3d.js against shared/3d/heart.glb and its sidecar JSON files:
//   node --test shared/3d/runtime/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ANATOMICAL_CUT_ORDER,
  ANATOMY_BY_KEY,
  ANATOMY_GROUPS,
  CONDUCTION_CUT_ORDER,
  CONDUCTION_CUT_PRESETS,
  CONDUCTION_STAGES,
  CUT_PRESETS,
  SurfaceMesh,
  WAVEFRONT_SCHEMES,
  areaWeightedCentroid,
  buildEcgTiming,
  buildStreamlines,
  classifyMesh,
  computeCutPlaneSpec,
  computeCutawayViewDirection,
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

/** Reads a glTF accessor as a flat typed array, de-interleaving strided buffer views (heart.glb's are). */
function readAccessor(idx) {
  const acc = glb.accessors[idx];
  const bv = glb.bufferViews[acc.bufferView];
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type];
  const kinds = {
    5126: [Float32Array, 4, 'getFloat32'],
    5125: [Uint32Array, 4, 'getUint32'],
    5123: [Uint16Array, 2, 'getUint16'],
  };
  if (!kinds[acc.componentType]) throw new Error(`unexpected componentType ${acc.componentType}`);
  const [TypedArray, size, get] = kinds[acc.componentType];
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? comps * size;
  const view = new DataView(glbBin.buffer, glbBin.byteOffset, glbBin.byteLength);
  const out = new TypedArray(acc.count * comps);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < comps; c++) out[i * comps + c] = view[get](base + i * stride + c * size, true);
  }
  return out;
}

// Column-major 4x4 helpers for glTF node transforms (`matrix` from 3ds Max, TRS from Blender).
const mat4Mul = (a, b) => Array.from({ length: 16 }, (_, i) => {
  const c = Math.floor(i / 4), r = i % 4;
  return a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
});
function nodeLocalMatrix(node) {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, (2 * (x * y + z * w)) * sx, (2 * (x * z - y * w)) * sx, 0,
    (2 * (x * y - z * w)) * sy, (1 - 2 * (x * x + z * z)) * sy, (2 * (y * z + x * w)) * sy, 0,
    (2 * (x * z + y * w)) * sz, (2 * (y * z - x * w)) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

/** Surface parts (positions, indices, world matrix) of every node in heart.glb using the named mesh. */
function meshWorldParts(meshName) {
  const meshIndex = glb.meshes.findIndex((m) => m.name === meshName);
  const parts = [];
  const visit = (nodeIndex, parent) => {
    const node = glb.nodes[nodeIndex];
    const world = mat4Mul(parent, nodeLocalMatrix(node));
    if (node.mesh === meshIndex) {
      for (const prim of glb.meshes[meshIndex].primitives) {
        parts.push({
          positions: readAccessor(prim.attributes.POSITION),
          indices: prim.indices === undefined ? null : readAccessor(prim.indices),
          matrix: world,
        });
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const root of glb.scenes[glb.scene ?? 0].nodes) visit(root, identity);
  return parts;
}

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

  // Conduction cut presets: ventricles and purkinje always slice the whole outer skin via runtime clip
  const sVent = resolveViewState(fullCaps, { mode: 'conduction', cutaway: true, cutPreset: 'ventricles' });
  assert.equal(sVent.cutPreset, 'ventricles');
  assert.equal(sVent.showOuterSkin, true);
  assert.equal(sVent.showCutawaySkin, false);
  assert.equal(sVent.useRuntimeClip, true);

  const sPurk = resolveViewState(fullCaps, { mode: 'conduction', cutaway: true, cutPreset: 'purkinje' });
  assert.equal(sPurk.cutPreset, 'purkinje');
  assert.equal(sPurk.showOuterSkin, true);
  assert.equal(sPurk.showCutawaySkin, false);
  assert.equal(sPurk.useRuntimeClip, true);

  // Standard anatomical planes always use runtime clipping on the whole outer skin
  for (const plane of ANATOMICAL_CUT_ORDER) {
    const sPlane = resolveViewState(fullCaps, { mode: 'anatomy', cutaway: true, cutPreset: plane });
    assert.equal(sPlane.cutPreset, plane);
    assert.equal(sPlane.showOuterSkin, true);
    assert.equal(sPlane.showCutawaySkin, false);
    assert.equal(sPlane.useRuntimeClip, true);
  }

  // Unknown cut preset falls back cleanly to 'center'
  const sUnknown = resolveViewState(fullCaps, { mode: 'conduction', cutaway: true, cutPreset: 'invalid' });
  assert.equal(sUnknown.cutPreset, 'center');
  assert.equal(sUnknown.showCutawaySkin, true);
  assert.equal(sUnknown.useRuntimeClip, false);
});

test('computeCutPlaneSpec anchors ventricles, center, and purkinje cuts to heart.conduction.json', () => {
  assert.deepEqual(CONDUCTION_CUT_ORDER, ['ventricles', 'center', 'purkinje']);
  for (const key of CONDUCTION_CUT_ORDER) {
    assert.ok(CONDUCTION_CUT_PRESETS[key].name.en);
    assert.ok(CONDUCTION_CUT_PRESETS[key].name.ru);
  }
  const nodes = normalizeConductionNodes(conductionRaw);
  const boxMin = [-0.05482, -0.04438, -0.04669];
  const boxMax = [0.04684, 0.06643, 0.04365];

  const vSpec = computeCutPlaneSpec('ventricles', boxMin, boxMax, nodes);
  assert.deepEqual(vSpec.normal, [0, -1, 0]);
  assert.ok(vSpec.defaultCutPosition > 0.5 && vSpec.defaultCutPosition < 0.8);
  // SA node (upper atrium) is clipped away (dot < 0); apex (ventricle) is kept (dot > 0)
  const sa = nodes.find((n) => n.key === 'sa').anchor;
  const apex = nodes.find((n) => n.key === 'apex').anchor;
  const evalPlane = (spec, pt) => spec.normal[0] * pt[0] + spec.normal[1] * pt[1] + spec.normal[2] * pt[2] + spec.constant;
  assert.ok(evalPlane(vSpec, sa) < 0, 'SA node should be clipped in ventricles cut');
  assert.ok(evalPlane(vSpec, apex) > 0, 'Apex should remain visible in ventricles cut');

  const pSpec = computeCutPlaneSpec('purkinje', boxMin, boxMax, nodes);
  const purk = nodes.find((n) => n.key === 'purkinje').anchor;
  near(evalPlane(pSpec, purk), 0, 1e-3);
  assert.ok(evalPlane(pSpec, apex) > 0, 'Apex should remain visible in purkinje cut');

  const cSpec = computeCutPlaneSpec('center', boxMin, boxMax, nodes);
  near(cSpec.defaultCutPosition, 0.5, 1e-3);

  // Standard anatomical planes (Coronal, Sagittal, Axial) center on the heart bounding box
  assert.deepEqual(ANATOMICAL_CUT_ORDER, ['coronal', 'sagittal', 'axial']);
  for (const key of ANATOMICAL_CUT_ORDER) {
    assert.ok(CUT_PRESETS[key].name.en);
    assert.ok(CUT_PRESETS[key].name.ru);
    const spec = computeCutPlaneSpec(key, boxMin, boxMax, nodes);
    near(spec.defaultCutPosition, 0.5, 1e-3);
  }
  assert.deepEqual(computeCutPlaneSpec('coronal', boxMin, boxMax, nodes).normal, [0, 0, -1]);
  assert.deepEqual(computeCutPlaneSpec('sagittal', boxMin, boxMax, nodes).normal, [-1, 0, 0]);
  assert.deepEqual(computeCutPlaneSpec('axial', boxMin, boxMax, nodes).normal, [0, -1, 0]);
});

// ----------------------------------------------------------------------------- authored cutaway view

test('areaWeightedCentroid and computeCutawayViewDirection point at the missing wall of a cube', () => {
  // Unit cube surface as 12 triangles; dropping the +X face leaves an opening facing +X.
  const corner = (i) => [i & 1, (i >> 1) & 1, (i >> 2) & 1];
  const faces = {
    '-x': [0, 4, 6, 2], '+x': [1, 3, 7, 5], '-y': [0, 1, 5, 4],
    '+y': [2, 6, 7, 3], '-z': [0, 2, 3, 1], '+z': [4, 5, 7, 6],
  };
  const cube = (omit) => {
    const pos = [];
    for (const [key, [a, b, c, d]] of Object.entries(faces)) {
      if (key === omit) continue;
      for (const v of [a, b, c, a, c, d]) pos.push(...corner(v));
    }
    return [{ positions: Float32Array.from(pos) }];
  };

  const whole = areaWeightedCentroid(cube(null));
  near(whole.area, 6);
  whole.centroid.forEach((v) => near(v, 0.5));
  const open = areaWeightedCentroid(cube('+x'));
  near(open.area, 5);
  near(open.centroid[0], 0.4);

  assert.deepEqual(computeCutawayViewDirection(cube(null), cube('+x')).map((v) => +v.toFixed(9)), [1, 0, 0]);
  assert.deepEqual(computeCutawayViewDirection(cube(null), cube('-y')).map((v) => +v.toFixed(9)), [0, -1, 0]);

  // A transform moves the centroid; rotating both skins rotates the direction with them.
  const shifted = cube(null).map((p) => ({ ...p, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1] }));
  near(areaWeightedCentroid(shifted).centroid[0], 10.5);
  const rotZ90 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; // +X -> +Y
  const rotated = (omit) => cube(omit).map((p) => ({ ...p, matrix: rotZ90 }));
  assert.deepEqual(computeCutawayViewDirection(rotated(null), rotated('+x')).map((v) => +v.toFixed(9)), [0, 1, 0]);

  // No usable opening: identical skins, an offset under minOffset, or no area at all.
  assert.equal(computeCutawayViewDirection(cube(null), cube(null)), null);
  assert.equal(computeCutawayViewDirection(cube(null), cube('+x'), 0.2), null);
  assert.equal(computeCutawayViewDirection([], cube('+x')), null);
  assert.equal(areaWeightedCentroid([{ positions: new Float32Array(9) }]), null);
});

test('computeCutawayViewDirection looks into the heart_half opening of heart.glb', () => {
  const dir = computeCutawayViewDirection(meshWorldParts('hear'), meshWorldParts('heart_half'), 0.001);
  assert.ok(dir, 'heart_half should differ from hear by a removed wall');
  near(Math.hypot(...dir), 1, 1e-9);
  // Heart3DDialog.ComputeCutawayViewDirection gives about (0.83, 0.38, 0.40) for this model; the
  // visibility search put the best views on a broad plateau around (0.74, 0.49, 0.46).
  const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  assert.ok(dot(dir, unit([0.83, 0.38, 0.40])) > 0.999, `direction ${dir.map((v) => v.toFixed(3))}`);
  assert.ok(dot(dir, unit([0.74, 0.49, 0.46])) > 0.97);
  assert.ok(dot(dir, [0, 0, 1]) < 0.5, 'the opening is not seen from the anterior view');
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
