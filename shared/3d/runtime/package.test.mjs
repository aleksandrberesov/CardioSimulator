// Acceptance checklist of Docs/asset-spec-3d-heart.md §14, run against the asset set in shared/3d/:
//   node --test "shared/3d/runtime/*.test.mjs"
//
// One test per checklist item (items with two parts are split). Since plan stage 6 the set meets all of
// them (Docs/plans/2026-12-3d-heart-asset-spec-conformity.md §5). How the viewers use these files is tested
// in cardiosim3d.test.mjs.
//
// To check another folder with the same layout, such as a delivery, set CARDIOSIM_ASSET_DIR to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BEAT_SHAPES, CORONARY_CODES, MANIFEST_FILE_KEYS, classifyMesh, coronaryCodeOfMesh, parseCoronaries, parseManifest } from './cardiosim3d.js';
import { decodePng, embeddedImage, imageSize, meshWorldParts, readAccessor, readGlb, transformPoint } from './gltf-reader.mjs';

const assetDir = process.env.CARDIOSIM_ASSET_DIR || fileURLToPath(new URL('../', import.meta.url));
const asset = (name) => join(assetDir, name);
const model = readGlb(asset('heart.glb'));
const gltf = model.json;
const meshNames = gltf.meshes.map((m) => m.name);
const byRole = (role) => meshNames.filter((n) => classifyMesh(n) === role);
const meshNamed = (name) => gltf.meshes.find((m) => m.name === name);
/** Strict UTF-8 JSON (§13): invalid UTF-8 throws instead of turning into U+FFFD. */
const readJson = (name) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(asset(name))));
/** heart.<stem>.png / .jpg / .jpeg, whichever exists. */
const imageFile = (stem) => ['png', 'jpg', 'jpeg'].map((ext) => `heart.${stem}.${ext}`).find((f) => existsSync(asset(f)));

const LOCATORS = ['sa', 'atria', 'av', 'his', 'bundles', 'purkinje', 'apex'].map((k) => `cond_node_${k}`);
// §3 file names: the manifest, the model, and every file its `files` map can name
const SPEC_FILES = ['heart.manifest.json', 'heart.glb', ...Object.values(MANIFEST_FILE_KEYS).flat()];

/** World-space vertex positions of the named meshes, as one flat [x, y, z, ...] array. */
function worldPoints(names) {
  const out = [];
  for (const name of names) {
    for (const { positions, matrix } of meshWorldParts(model, name)) {
      for (let i = 0; i < positions.length; i += 3) out.push(...transformPoint(matrix, positions[i], positions[i + 1], positions[i + 2]));
    }
  }
  return out;
}

function bounds(p) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], sum = [0, 0, 0];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[i + k]);
      max[k] = Math.max(max[k], p[i + k]);
      sum[k] += p[i + k];
    }
  }
  const n = p.length / 3;
  return { min, max, centroid: sum.map((s) => s / n), maxDim: Math.max(...max.map((v, k) => v - min[k])) };
}

function nearestDistance(p, q) {
  let best = Infinity;
  for (let i = 0; i < p.length; i += 3) best = Math.min(best, Math.hypot(p[i] - q[0], p[i + 1] - q[1], p[i + 2] - q[2]));
  return best;
}

/** Size of the base-colour atlas of a mesh's material, read from the embedded image. */
function baseColourAtlasSize(meshName) {
  const prim = meshNamed(meshName).primitives[0];
  const info = gltf.materials[prim.material]?.pbrMetallicRoughness?.baseColorTexture;
  assert.ok(info, `${meshName} has no base colour texture`);
  return imageSize(embeddedImage(model, gltf.textures[info.index].source));
}

// ----------------------------------------------------------------------------- §14 items

test('§14.1 heart.manifest.json is valid, points at heart.glb and lists every file of the set', () => {
  const raw = readJson('heart.manifest.json');
  const manifest = parseManifest(raw);
  assert.ok(manifest, 'not a version-1 manifest (§10)');
  assert.ok(manifest.titleRu && manifest.titleEn, 'titleRu and titleEn are required');
  assert.equal(manifest.model, 'heart.glb');
  assert.ok(raw.defaultView === undefined || manifest.defaultView, `unknown defaultView ${raw.defaultView}`);
  for (const [key, file] of Object.entries(raw.files ?? {})) {
    assert.ok(manifest.files[key] === file, `files.${key} (${file}) is not a known key with a plain file name`);
  }
  // Every file named exists, and every file of the set is named: the package (§12) is built from this list.
  const named = new Set(['heart.manifest.json', manifest.model, ...Object.values(manifest.files)]);
  for (const file of named) assert.ok(existsSync(asset(file)), `the manifest names ${file}, which is missing`);
  for (const file of readdirSync(assetDir).filter((f) => f.startsWith('heart.'))) {
    assert.ok(named.has(file), `${file} is not in the manifest`);
  }
});

test('§14.2 heart.glb is glTF 2.0: front +Z, base +Y, one scale in metres', () => {
  assert.equal(model.version, 2);
  const outerNames = byRole('outer');
  assert.ok(outerNames.length > 0, 'no outer heart skin');
  const outer = worldPoints(outerNames);
  const box = bounds(outer);
  assert.ok(box.maxDim > 0.08 && box.maxDim < 0.16, `the outer skin is ${box.maxDim.toFixed(3)} m across, a heart is ~0.12 m`);

  // Every heart layer sits in the skin's frame: same scale, centre and orientation.
  for (const name of ['cutaway', 'coronary', 'conduction'].flatMap(byRole)) {
    const b = bounds(worldPoints([name]));
    for (let k = 0; k < 3; k++) {
      assert.ok(b.min[k] >= box.min[k] - 0.01 && b.max[k] <= box.max[k] + 0.01, `${name} is outside the outer skin's frame`);
    }
  }
  // Scaffold in metres too: nothing human-scale is larger than 2.5 m or smaller than 5 cm.
  for (const name of [...byRole('leads'), ...byRole('silhouette')]) {
    const { maxDim } = bounds(worldPoints([name]));
    assert.ok(maxDim > 0.05 && maxDim < 2.5, `${name} is ${maxDim.toFixed(3)} m across: wrong units?`);
  }

  // Orientation, read through the anatomy anchors placed on this model: each must lie on the skin it is
  // shown on (so a turned or mirrored model fails here), and they must sit where anatomy puts them.
  const anchors = new Map(readJson('heart.anatomy.json').anchors.map((a) => [a.key, a]));
  const cutaway = worldPoints(byRole('cutaway'));
  const whole = worldPoints([...outerNames, ...byRole('coronary')]); // the branches lie on the outer skin
  for (const a of anchors.values()) {
    const skins = { whole: [whole], cutaway: [cutaway], both: [whole, cutaway] }[a.skin];
    for (const skin of skins) {
      const d = nearestDistance(skin, a.position);
      assert.ok(d < 0.003, `anchor ${a.key} is ${(d * 1000).toFixed(1)} mm off the ${a.skin} skin`);
    }
  }
  const c = box.centroid;
  const apex = anchors.get('apex').position;
  assert.ok(apex[0] > c[0] && apex[1] < c[1] && apex[2] > c[2], 'the apex should point left (+X), down (-Y) and forward (+Z)');
  for (const key of ['aorta', 'pulmonary_trunk', 'svc']) {
    assert.ok(anchors.get(key).position[1] > c[1], `${key} should leave the heart upwards (+Y)`);
  }
  assert.ok(anchors.get('right_ventricle').position[2] > anchors.get('left_atrium').position[2],
    'the right ventricle should be in front of (+Z) the left atrium');
});

test('§14.3 skins heart_real_* and heart_cutaway_* are present', () => {
  // (that they hold up in X-ray is for the review renders and the preview, not this test)
  assert.ok(meshNames.some((n) => n.startsWith('heart_real_')), 'no heart_real_* mesh');
  // heart_edu_* is the obsolete synonym of heart_cutaway_* (§4.1)
  assert.ok(meshNames.some((n) => n.startsWith('heart_cutaway_') || n.startsWith('heart_edu_')), 'no heart_cutaway_* mesh');
  for (const name of [...byRole('outer'), ...byRole('cutaway')]) {
    assert.ok(/^heart_(real|cutaway|edu)_/.test(name), `skin ${name} is not named heart_real_* or heart_cutaway_*`);
  }
});

test('§14.4 coronary branches coro_<CODE>_* include LAD, LCX, RCA and match heart.coronaries.json', () => {
  const branches = meshNames.filter((n) => n.startsWith('coro_'));
  for (const name of branches) assert.ok(coronaryCodeOfMesh(name), `${name} has no §5 code`);
  const codes = new Set(branches.map(coronaryCodeOfMesh));
  for (const code of ['LAD', 'LCX', 'RCA']) assert.ok(codes.has(code), `no coro_${code}_* mesh`);
  const vessels = readJson('heart.coronaries.json').vessels;
  assert.deepEqual([...codes].sort(), vessels.map((v) => v.code).sort(), 'codes in heart.glb and heart.coronaries.json differ');
  for (const v of vessels) {
    assert.ok(CORONARY_CODES.includes(v.code), `${v.code} is not a §5 code`);
    assert.ok(v.name_ru && v.name_en, `${v.code} needs name_ru and name_en`);
    assert.ok(v.parent === null || codes.has(v.parent), `${v.code}: parent ${v.parent} is not a branch of the model`);
    assert.ok(Array.isArray(v.affectedLeads) && v.affectedLeads.length > 0, `${v.code} has no affectedLeads`);
  }
  assert.equal(parseCoronaries(readJson('heart.coronaries.json')).size, vessels.length);
  // The anatomy pins of the three main arteries sit on their own branches.
  const anchors = new Map(readJson('heart.anatomy.json').anchors.map((a) => [a.key, a]));
  for (const key of ['rca', 'lad', 'lcx']) {
    const own = worldPoints(branches.filter((n) => coronaryCodeOfMesh(n) === key.toUpperCase()));
    const d = nearestDistance(own, anchors.get(key).position);
    assert.ok(d < 0.001, `the ${key} pin is ${(d * 1000).toFixed(1)} mm from the ${key.toUpperCase()} branch`);
  }
});

test('§14.5 all 7 cond_node_* locators are present and the cond_* meshes are bright', () => {
  const empties = new Set(gltf.nodes.filter((n) => n.mesh === undefined).map((n) => n.name));
  for (const name of LOCATORS) assert.ok(empties.has(name), `no locator ${name}`);
  const meshes = byRole('conduction');
  assert.ok(meshes.length > 0, 'no cond_* meshes');
  for (const name of meshes) {
    const mat = gltf.materials[meshNamed(name).primitives[0].material] ?? {};
    // The Windows importer reads base colour only (§4), so the colour itself must be bright.
    const [r, g, b] = mat.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1];
    assert.ok(0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45, `${name}: base colour too dark`);
    assert.ok(Math.max(...(mat.emissiveFactor ?? [0, 0, 0])) > 0, `${name}: no emission`);
  }
  const tris = meshes.reduce((sum, n) => sum + gltf.accessors[meshNamed(n).primitives[0].indices].count / 3, 0);
  assert.ok(tris <= 50_000, `the conduction system has ${tris} triangles, the budget is 50,000 (plan stage 4)`);
});

test('§14.6 leads and scaffold are meshes of their own', () => {
  assert.ok(byRole('leads').length > 0, 'no lead meshes');
  assert.ok(byRole('silhouette').length > 0, 'no scaffold (body silhouette) mesh');
});

test('§14.6 leads and scaffold meshes are named leads_* and scaffold_*', () => {
  for (const name of byRole('leads')) assert.ok(name.startsWith('leads_'), `${name} should be leads_*`);
  for (const name of byRole('silhouette')) assert.ok(name.startsWith('scaffold_'), `${name} should be scaffold_*`);
});

// The axes of the lead scheme (plan stage 5): every lead an axis through the centre of its ring, an
// arrowhead at the positive pole and dashes towards the negative one; the hexaxial system of the limb
// leads in the frontal ring, V1-V6 in the horizontal one, each pointing at its label.
test('§14.6 leads_axes: the hexaxial system in the frontal ring, V1-V6 in the horizontal one', () => {
  assert.ok(meshNamed('leads_axes'), 'no leads_axes mesh');
  // The viewers ink untextured lead meshes for the theme; the Windows importer reads the base colour,
  // so that alone must show on the light background.
  const mat = gltf.materials[meshNamed('leads_axes').primitives[0].material] ?? {};
  assert.equal(mat.pbrMetallicRoughness?.baseColorTexture, undefined, 'leads_axes should be untextured, like the other lead meshes');
  const [r, g, b] = mat.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1];
  assert.ok(0.2126 * r + 0.7152 * g + 0.0722 * b < 0.3, 'leads_axes: base colour too light for a light background');

  const rings = bounds(worldPoints(['leads_electrodes']));
  const c = rings.min.map((v, k) => (v + rings.max[k]) / 2);
  const outer = rings.maxDim / 2;
  const axes = worldPoints(['leads_axes']);
  const pts = [];
  for (let i = 0; i < axes.length; i += 3) pts.push([axes[i] - c[0], axes[i + 1] - c[1], axes[i + 2] - c[2]]);
  const radius = (p) => Math.hypot(...p);
  const reach = Math.max(...pts.map(radius));
  // Nothing leaves the rings, so the leads view frames the scheme as before.
  assert.ok(reach < outer, 'leads_axes reaches beyond the rings');

  // In-plane angles: frontal as on the ECG (from the subject's left, positive downwards), horizontal from
  // the subject's left towards the front.
  const planes = {
    frontal: { off: (p) => p[2], angle: (p) => Math.atan2(-p[1], p[0]) * 180 / Math.PI },
    horizontal: { off: (p) => p[1], angle: (p) => Math.atan2(p[2], p[0]) * 180 / Math.PI },
  };
  const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

  // Arrow tips: single points out at the ring (the ends of the dashes there are small circles).
  const far = [];
  for (const p of pts) {
    if (radius(p) > 0.95 * reach && !far.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-5)) far.push(p);
  }
  const tips = far.filter((p) => !far.some((q) => q !== p && Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 0.002));
  const tipsIn = (plane) => tips.filter((p) => Math.abs(planes[plane].off(p)) < 0.001).map(planes[plane].angle);

  const hexaxial = { I: 0, II: 60, III: 120, aVF: 90, aVL: -30, aVR: -150 };
  const frontalTips = tipsIn('frontal');
  assert.equal(frontalTips.length, 6, `expected 6 arrowheads in the frontal ring, found ${frontalTips.length}`);
  for (const [lead, angle] of Object.entries(hexaxial)) {
    assert.ok(frontalTips.some((a) => diff(a, angle) < 0.5), `no arrowhead for ${lead} at ${angle}°`);
  }
  const horizontalTips = tipsIn('horizontal');
  assert.equal(horizontalTips.length, 6, `expected 6 arrowheads (V1-V6) in the horizontal ring, found ${horizontalTips.length}`);

  // Every arrowhead points at a label, and the labels have no spokes of their own any more.
  const labels = worldPoints(['leads_labels']).map((v, i, a) => (i % 3 === 0 ? [a[i] - c[0], a[i + 1] - c[1], a[i + 2] - c[2]] : null)).filter(Boolean);
  for (const tip of tips) {
    const d = Math.min(...labels.map((q) => Math.hypot(q[0] - tip[0], q[1] - tip[1], q[2] - tip[2])));
    assert.ok(d < 0.015, `the arrowhead at [${tip.map((v) => v.toFixed(3))}] is ${(d * 1000).toFixed(0)} mm from the nearest label`);
  }
  assert.ok(Math.min(...labels.map(radius)) > 0.1, 'leads_labels still has spokes reaching to the centre');

  // The shafts lie on the axes and their opposite halves only; each negative half is there.
  for (const [plane, poles] of [['frontal', frontalTips], ['horizontal', horizontalTips]]) {
    const shaft = pts.filter((p) => Math.abs(planes[plane].off(p)) < 0.001 && radius(p) > 0.06 && radius(p) < 0.12).map(planes[plane].angle);
    const lines = [...poles, ...poles.map((a) => a + 180)];
    for (const a of shaft) assert.ok(lines.some((l) => diff(a, l) < 1.2), `${plane}: a piece of axis at ${a.toFixed(1)}° belongs to no lead`);
    for (const a of poles) assert.ok(shaft.some((s) => diff(s, a + 180) < 1.2), `${plane}: no negative half opposite ${a.toFixed(0)}°`);
  }
});

// The sets a viewer shows on request (asset-spec §4.1 leads_*_extra, leads_*_nehb); the twelve leads above do
// not know of them.
test('§14.6 the additional chest leads V3R-V6R and V7-V9 in the horizontal ring, the Nehb leads between their electrodes', () => {
  const rings = bounds(worldPoints(['leads_electrodes']));
  const c = rings.min.map((v, k) => (v + rings.max[k]) / 2);
  const relative = (name) => {
    const p = worldPoints([name]);
    return Array.from({ length: p.length / 3 }, (_, i) => [0, 1, 2].map((k) => p[i * 3 + k] - c[k]));
  };
  const angle = (p) => Math.atan2(p[2], p[0]) * 180 / Math.PI;
  const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const axes = relative('leads_axes_extra');
  const reach = Math.max(...axes.map((p) => Math.hypot(...p)));
  assert.ok(reach < rings.maxDim / 2, 'the axes reach beyond the rings');
  const far = axes.filter((p) => Math.hypot(...p) > 0.99 * reach);
  const tips = [];
  for (const p of far) if (!tips.some((t) => diff(angle(t), angle(p)) < 3)) tips.push(p);
  const expected = { V3R: 140, V4R: 153, V5R: 167, V6R: 180, V7: -25, V8: -50, V9: -75 };
  assert.equal(tips.length, 7, `${tips.length} arrowheads`);
  const labels = relative('leads_labels_extra');
  for (const [lead, a] of Object.entries(expected)) {
    const tip = tips.find((p) => Math.abs(p[1]) < 0.001 && diff(angle(p), a) < 0.5);
    assert.ok(tip, `no arrowhead for ${lead} at ${a}°`);
    assert.ok(Math.min(...labels.map((q) => Math.hypot(...q.map((v, k) => v - tip[k])))) < 0.015, `${lead} has no label`);
  }
  // Nehb: D from the 2nd right intercostal space to V7, A from there to V4, I from V7 to V4
  const nehb = relative('leads_axes_nehb');
  const at = { V4: 54, V7: -25 };
  for (const [lead, a] of Object.entries(at)) assert.ok(nehb.some((p) => Math.abs(p[1]) < 0.006 && diff(angle(p), a) < 2 && Math.hypot(...p) > 0.13), `no electrode at ${lead}`);
  assert.ok(nehb.some((p) => p[0] < -0.05 && p[1] > 0.07 && p[2] > 0.07), 'no electrode at the right side of the breastbone');
  assert.ok(relative('leads_labels_nehb').length > 100, 'the Nehb leads have no labels');
});

test('§14.7 each skin has one UV set in [0, 1] that every texture of its material uses', () => {
  const skins = [...byRole('outer'), ...byRole('cutaway'), ...byRole('coronary')];
  assert.ok(skins.length >= 2, 'expected an outer and a cutaway skin');
  for (const name of skins) {
    for (const prim of meshNamed(name).primitives) {
      assert.ok(prim.attributes.TEXCOORD_0 !== undefined, `${name} has no UV`);
      assert.equal(prim.attributes.TEXCOORD_1, undefined, `${name} has a second UV set`);
      const uv = readAccessor(model, prim.attributes.TEXCOORD_0);
      for (const v of uv) assert.ok(v >= 0 && v <= 1, `${name} has a UV outside [0, 1]: ${v}`);
      const mat = gltf.materials[prim.material];
      const infos = [mat.pbrMetallicRoughness?.baseColorTexture, mat.pbrMetallicRoughness?.metallicRoughnessTexture,
        mat.normalTexture, mat.occlusionTexture, mat.emissiveTexture].filter(Boolean);
      for (const info of infos) assert.equal(info.texCoord ?? 0, 0, `${name}: a texture uses another UV set`);
    }
  }
});

test('§14.7 healthy and infarct maps match the skin atlas in resolution', () => {
  const materials = new Set([...byRole('outer'), ...byRole('coronary')].map((n) => meshNamed(n).primitives[0].material));
  assert.equal(materials.size, 1, 'the outer skin and the branches should share one material: one atlas for the maps');
  const sizes = byRole('outer').map(baseColourAtlasSize);
  const { width, height } = sizes[0];
  for (const s of sizes) assert.deepEqual([s.width, s.height], [width, height], 'outer skins use atlases of different sizes');
  assert.ok(width === height && [2048, 4096].includes(width), `atlas is ${width}x${height}, §4 asks for 2048² (max 4096²)`);
  for (const stem of ['healthy', 'infarct', 'mask']) {
    const file = imageFile(stem);
    if (!file && stem === 'mask') continue; // optional stand-in (§7)
    assert.ok(file, `no heart.${stem}.* map`);
    const s = imageSize(readFileSync(asset(file)));
    assert.deepEqual([s.width, s.height], [width, height], `${file} is ${s.width}x${s.height}, the atlas ${width}x${height}`);
  }
});

test('§14.7 the territory atlas matches the skin atlas in resolution', () => {
  const { width, height } = baseColourAtlasSize(byRole('outer')[0]);
  const s = imageSize(readFileSync(asset('heart.territories.png')));
  assert.deepEqual([s.width, s.height], [width, height]);
});

test('§14.8 the territory atlas has flat colours: black and the keyColors of heart.territories.json', () => {
  const meta = readJson('heart.territories.json');
  const png = decodePng(readFileSync(asset(meta.atlas ?? 'heart.territories.png')));
  const hex = (r, g, b) => [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  const keys = new Set(meta.territories.map((t) => t.keyColor.replace('#', '').toUpperCase()));
  const seen = new Set();
  for (let i = 0; i < png.width * png.height; i++) {
    const o = i * png.channels;
    const colour = png.channels >= 3 ? hex(png.data[o], png.data[o + 1], png.data[o + 2]) : hex(png.data[o], png.data[o], png.data[o]);
    if (png.channels === 4 || png.channels === 2) assert.equal(png.data[o + png.channels - 1], 255, 'the atlas must be opaque');
    assert.ok(colour === '000000' || keys.has(colour), `pixel ${i % png.width},${Math.floor(i / png.width)} is #${colour}: blended edge or unknown zone`);
    seen.add(colour);
  }
  for (const key of keys) assert.ok(seen.has(key), `zone colour #${key} does not appear in the atlas`);
  const vessels = new Set(readJson('heart.coronaries.json').vessels.map((v) => v.code));
  for (const t of meta.territories) assert.ok(vessels.has(t.vessel), `zone ${t.code}: vessel ${t.vessel} is not in heart.coronaries.json`);
});

test('§14.9 one seamless `beat` clip, no root motion, about 30 fps', () => {
  const anims = gltf.animations ?? [];
  assert.equal(anims.length, 1, `expected one animation, found ${anims.length}`);
  const [beat] = anims;
  assert.equal(beat.name, 'beat');
  const roots = new Set(gltf.scenes[gltf.scene ?? 0].nodes);
  for (const ch of beat.channels) {
    assert.ok(!(roots.has(ch.target.node) && ch.target.path !== 'weights'),
      `root node ${gltf.nodes[ch.target.node].name} has a ${ch.target.path} channel (root motion)`);
  }
  for (const s of beat.samplers) {
    const t = readAccessor(model, s.input);
    const v = readAccessor(model, s.output);
    const per = v.length / t.length;
    assert.ok(Math.abs(t[0]) < 1e-6, 'the clip should start at 0 s');
    const steps = Array.from(t.slice(1), (x, i) => x - t[i]).sort((a, b) => a - b);
    const step = steps[Math.floor(steps.length / 2)];
    assert.ok(step > 1 / 40 && step < 1 / 24, `keys every ${step.toFixed(4)} s, expected ~1/30 s`);
    for (let k = 0; k < per; k++) {
      assert.ok(Math.abs(v[k] - v[v.length - per + k]) < 1e-3, 'the first and last frames differ: the loop has a seam');
    }
  }
});

test('§4.3 the `beat` clip moves every layer of the heart, and nothing else', () => {
  const [beat] = gltf.animations;
  const driven = new Set(beat.channels.map((ch) => gltf.nodes[ch.target.node].mesh));
  for (const [i, mesh] of gltf.meshes.entries()) {
    const heart = ['outer', 'cutaway', 'coronary', 'conduction'].includes(classifyMesh(mesh.name));
    assert.equal(driven.has(i), heart, `${mesh.name} ${heart ? 'does not beat' : 'beats, but is no part of the heart'}`);
    if (!heart) continue;
    const shapes = classifyMesh(mesh.name) === 'cutaway' ? BEAT_SHAPES : BEAT_SHAPES.slice(0, 2); // only there are the valves seen
    assert.deepEqual(mesh.extras?.targetNames, shapes, mesh.name);
    for (const target of mesh.primitives.flatMap((p) => p.targets)) {
      assert.deepEqual(Object.keys(target).sort(), ['NORMAL', 'POSITION'], mesh.name);
      for (const a of Object.values(target)) assert.ok(!gltf.accessors[a].sparse, `${mesh.name}: not every importer reads sparse targets`);
    }
  }
});

test('§14.10 every heart.*.json file is valid UTF-8 JSON', () => {
  const files = readdirSync(assetDir).filter((f) => f.startsWith('heart.') && f.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const f of files) assert.doesNotThrow(() => readJson(f), `${f} is not valid UTF-8 JSON`);
});

test('§14.10 file names follow §3', () => {
  const files = readdirSync(assetDir).filter((f) => f.startsWith('heart.'));
  for (const f of files) assert.ok(SPEC_FILES.includes(f), `${f} is not a §3 file name`);
});
