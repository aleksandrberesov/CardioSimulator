// Tests for cardiosim3d.js against shared/3d/heart.glb and its sidecar JSON files:
//   node --test "shared/3d/runtime/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ANATOMICAL_CUT_ORDER,
  ANATOMY_BY_KEY,
  ANATOMY_GROUPS,
  BEAT_CLIP,
  CONDUCTION_CUT_ORDER,
  CONDUCTION_CUT_PRESETS,
  CONDUCTION_STAGES,
  CORONARY_CODES,
  CONDUCTION_LOCATOR_PREFIX,
  CONDUCTION_NET_SUFFIX,
  CUT_PRESETS,
  DEFAULT_DOMINANCE,
  DEFAULT_TIMI,
  ECG_LEADS,
  HeartModelDriver,
  MANIFEST_FILE_KEYS,
  SurfaceMesh,
  TIMI_GRADES,
  WAVEFRONT_SCHEMES,
  applyDominance,
  areaWeightedCentroid,
  beatClipPosition,
  buildEcgTiming,
  buildStreamlines,
  buildZoneMask,
  classifyMesh,
  computeCutPlaneSpec,
  computeCutawayViewDirection,
  conductionArrivals,
  conductionStageAt,
  coronaryCodeOfMesh,
  coronaryLineage,
  ecgSampleAt,
  isAnatomySkinShown,
  nearestPointFinder,
  normalizeConductionNodes,
  occlusionEffect,
  parseAnatomyAnchors,
  parseCoronaries,
  parseManifest,
  parseTerritories,
  parseTerritoryRules,
  phaseCaptionForKey,
  resolveConductionNodes,
  resolveViewState,
  sampleConduction,
  sampleWavefrontScheme,
  softenMask,
  solveChambers,
  solveEikonal,
  timiGrade,
  timiSeverity,
  wavefrontIntensity,
  zonesOfVessel,
} from './cardiosim3d.js';
import {
  decodePng, meshWorldParts as modelMeshWorldParts, readAccessor as readModelAccessor, readGlb, transformPoint,
} from './gltf-reader.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const model = readGlb(here('../heart.glb'));
const glb = model.json;
const anatomyRaw = readFileSync(here('../heart.anatomy.json'), 'utf8');
const conductionRaw = readFileSync(here('../heart.conduction.json'), 'utf8');
const hotspotsRaw = readFileSync(here('../heart.hotspots.json'), 'utf8');
const coronariesRaw = readFileSync(here('../heart.coronaries.json'), 'utf8');
const manifestRaw = readFileSync(here('../heart.manifest.json'), 'utf8');
const territoriesRaw = readFileSync(here('../heart.territories.json'), 'utf8');
let atlasPixels;
/** The decoded territory atlas (decoded once: it is 2048² pixels). */
const territoryAtlas = () => (atlasPixels ??= decodePng(readFileSync(here('../heart.territories.png'))));
const near = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

/** A glTF accessor of heart.glb as a flat typed array. */
const readAccessor = (idx) => readModelAccessor(model, idx);
/** Surface parts (positions, indices, world matrix) of every node in heart.glb using the named mesh. */
const meshWorldParts = (meshName) => modelMeshWorldParts(model, meshName);
/** Surface parts of every mesh with the given role (classifyMesh), as the driver collects them. */
const roleWorldParts = (role) => glb.meshes.filter((m) => classifyMesh(m.name) === role).flatMap((m) => meshWorldParts(m.name));
const branchNames = ['AM_1', 'D1_1', 'D2_1', 'LAD_1', 'LAD_2', 'LAD_3', 'LCX_1', 'LM_1', 'OM1_1', 'OM2_1',
  'PDA_1', 'PLB_1', 'RCA_1', 'RCA_2'].map((s) => `coro_${s}`);

const conductionNames = ['sa_node', 'internodal_1', 'internodal_2', 'av_node', 'his', 'bundle_right', 'bundle_left',
  'purkinje_right', 'purkinje_left', 'purkinje_right_net', 'purkinje_left_net'].map((s) => `cond_${s}`);

// ----------------------------------------------------------------------------- mesh classification

test('classifyMesh matches every mesh in shared/3d/heart.glb', () => {
  const roles = Object.fromEntries(glb.meshes.map((m) => [m.name, classifyMesh(m.name)]));
  assert.deepEqual(roles, {
    heart_real_myocardium: 'outer',
    heart_real_veins: 'outer',
    heart_cutaway_myocardium: 'cutaway',
    leads_axes: 'leads',
    leads_electrodes: 'leads',
    leads_labels: 'leads',
    scaffold_silhouette: 'silhouette',
    ...Object.fromEntries(branchNames.map((n) => [n, 'coronary'])),
    ...Object.fromEntries(conductionNames.map((n) => [n, 'conduction'])),
  });
});

test('classifyMesh also handles other §4.1 names and those of the 3ds Max model', () => {
  assert.equal(classifyMesh('heart_edu_myocardium'), 'cutaway'); // obsolete synonym of heart_cutaway_*
  assert.equal(classifyMesh('coro_LAD_prox'), 'coronary');
  assert.equal(classifyMesh('cond_purkinje'), 'conduction');
  assert.equal(classifyMesh('leads_V1_V6'), 'leads');
  assert.equal(classifyMesh('scaffold_body'), 'silhouette');
  // shared/3d/heart.glb before plan stage 1
  assert.equal(classifyMesh('hear'), 'outer');
  assert.equal(classifyMesh('heart_half'), 'cutaway');
  assert.equal(classifyMesh('Human_Silhouette'), 'silhouette');
  assert.equal(classifyMesh('ECG_Leads_System'), 'leads');
  assert.equal(classifyMesh('ECG_Leads_Text'), 'leads');
});

// ----------------------------------------------------------------------------- manifest

test('parseManifest reads heart.manifest.json: model, titles, default view and every sidecar', () => {
  const m = parseManifest(manifestRaw);
  assert.ok(m);
  assert.equal(m.model, 'heart.glb');
  assert.equal(m.defaultView, 'anterior');
  assert.ok(m.titleRu && m.titleEn);
  for (const [key, name] of Object.entries(m.files)) {
    assert.ok(MANIFEST_FILE_KEYS[key].includes(name), `${key}: ${name} is not a conventional name`);
  }
  assert.deepEqual(Object.keys(m.files).sort(),
    ['anatomy', 'conduction', 'coronaries', 'healthy', 'hotspots', 'infarct', 'mask', 'territories', 'territoryAtlas']);
});

test('parseManifest rejects what is not a version-1 manifest and drops bad file entries', () => {
  assert.equal(parseManifest('{bad json'), null);
  assert.equal(parseManifest([]), null);
  assert.equal(parseManifest({ version: 2, model: 'heart.glb' }), null);
  assert.equal(parseManifest({ version: 1, model: '../heart.glb' }), null);
  const m = parseManifest({
    version: 1,
    defaultView: 'sideways',
    files: { anatomy: 'heart.anatomy.json', mask: 'sub/heart.mask.png', bogus: 'x.json', hotspots: 3 },
  });
  assert.equal(m.model, 'heart.glb'); // conventional default
  assert.equal(m.defaultView, null);
  assert.equal(m.titleEn, null);
  assert.deepEqual(m.files, { anatomy: 'heart.anatomy.json' });
});

// ----------------------------------------------------------------------------- coronary arteries

test('coronaryCodeOfMesh reads the §5 code of a coro_<CODE>_* name', () => {
  assert.equal(coronaryCodeOfMesh('coro_LAD_2'), 'LAD');
  assert.equal(coronaryCodeOfMesh('coro_om1_1'), 'OM1');
  assert.equal(coronaryCodeOfMesh('coro_RCA'), 'RCA');
  for (const name of ['coro_XYZ_1', 'coro_LADX', 'heart_real_myocardium', '', null]) {
    assert.equal(coronaryCodeOfMesh(name), null, String(name));
  }
});

test('parseCoronaries reads heart.coronaries.json: every branch of the model, named, with its parents', () => {
  const vessels = parseCoronaries(coronariesRaw);
  const inModel = new Set(branchNames.map(coronaryCodeOfMesh));
  assert.deepEqual([...vessels.keys()].sort(), [...inModel].sort());
  for (const [code, v] of vessels) {
    assert.ok(CORONARY_CODES.includes(code));
    assert.ok(v.nameEn && v.nameRu && v.affectedLeads.length > 0, `${code} is incomplete`);
  }
  assert.deepEqual(coronaryLineage(vessels, 'D1'), ['D1', 'LAD', 'LM']);
  assert.deepEqual(coronaryLineage(vessels, 'PDA'), ['PDA', 'RCA']);
  assert.deepEqual(coronaryLineage(vessels, 'LM'), ['LM']);
});

test('parseCoronaries tolerates malformed input, and coronaryLineage a parent loop', () => {
  assert.equal(parseCoronaries('{bad').size, 0);
  assert.equal(parseCoronaries(null).size, 0);
  const vessels = parseCoronaries({
    vessels: [null, { code: 'nope' }, { code: 'lad', parent: 'LCX' }, { code: 'LCX', parent: 'LAD' },
      { code: 'LAD', name_en: 'again' }],
  });
  assert.deepEqual([...vessels.keys()], ['LAD', 'LCX']);
  assert.deepEqual(vessels.get('LAD'), {
    code: 'LAD', parent: 'LCX', territory: null, nameEn: null, nameRu: null, affectedLeads: [],
  });
  assert.deepEqual(coronaryLineage(vessels, 'LAD'), ['LAD', 'LCX']);
});

test('resolveViewState keeps the picked branch on the whole heart and drops it on the cutaway skin', () => {
  const caps = { hasAuthoredCutaway: true, hasCoronaries: true };
  assert.equal(resolveViewState(caps, { coronary: 'lad' }).coronary, 'LAD');
  assert.equal(resolveViewState(caps, { coronary: 'nope' }).coronary, null);
  assert.equal(resolveViewState({ hasAuthoredCutaway: true }, { coronary: 'LAD' }).coronary, null);
  const cut = resolveViewState(caps, { coronary: 'LAD', cutaway: true });
  assert.equal(cut.showCoronaries, false);
  assert.equal(cut.coronary, null);
  // a clipping-plane section keeps the whole heart, branches included
  const clipped = resolveViewState(caps, { coronary: 'LAD', cutaway: true, cutPreset: 'coronal' });
  assert.equal(clipped.showCoronaries, true);
  assert.equal(clipped.coronary, 'LAD');
});

// ----------------------------------------------------------------------------- supply territories

const codes = (zones) => zones.map((z) => z.code).sort();

test('parseTerritories reads heart.territories.json: the zones, their arteries, leads and key colours', () => {
  const zones = parseTerritories(territoriesRaw);
  const proper = zones.filter((z) => !z.parent);
  assert.deepEqual(Object.fromEntries(proper.map((z) => [z.code, z.vessel])), {
    ANTEROSEPTAL: 'LAD', ANTERIOR: 'LAD', LATERAL: 'LCX', POSTERIOR: 'RCA', INFERIOR: 'RCA', RIGHT_VENTRICLE: 'RCA',
  });
  assert.deepEqual(zones[0].colour, [255, 59, 48]);
  assert.ok(zones.every((z) => z.nameRu && z.nameEn));
  assert.ok(zones.every((z) => z.leads.length > 0), 'every zone names its leads');
  // the right-sided chest leads and the posterior ones the customer asked for (stage 3, questions 4 and 5)
  assert.deepEqual(zones.find((z) => z.code === 'RIGHT_VENTRICLE').leads, ['V3R', 'V4R', 'V5R', 'V6R']);
  assert.deepEqual(zones.find((z) => z.code === 'POSTERIOR').leads, ['V7', 'V8', 'V9']);
  // the smaller area of each side branch: its own, a shade of the colour of its parent zone, and no
  // different in leads
  const branches = zones.filter((z) => z.parent);
  assert.deepEqual(branches.map((z) => z.vessel).sort(), ['AM', 'D1', 'D2', 'OM1', 'OM2', 'PDA', 'PLB']);
  for (const area of branches) {
    const parent = proper.find((z) => z.code === area.parent);
    assert.ok(parent, `${area.code}: parent ${area.parent} is not a zone`);
    assert.ok(area.colour.every((c, k) => Math.abs(c - parent.colour[k]) <= 40), `${area.code} is not a shade of ${parent.code}`);
    assert.ok(parent.leads.every((l) => area.leads.includes(l)), `${area.code} shows its parent zone's leads`);
  }
  // every `territory` named in heart.coronaries.json is a zone of the atlas
  for (const v of parseCoronaries(coronariesRaw).values()) {
    if (v.territory) assert.ok(zones.some((z) => z.code === v.territory), `${v.code}: no zone ${v.territory}`);
  }
});

test('parseTerritories skips what cannot be painted', () => {
  assert.deepEqual(parseTerritories('{'), []);
  assert.deepEqual(parseTerritories(null), []);
  const zone = (code, vessel, keyColor) => ({ code, vessel, keyColor });
  const parsed = parseTerritories({
    territories: [zone('A', 'lad', '#010203'), zone('A', 'LCX', '#040506'), zone('B', 'XYZ', '#070809'),
      zone('C', 'RCA', '#000000'), zone('D', 'RCA', 'red'), zone('E', 'RCA', '010203'), null,
      { ...zone('F', 'd1', '#0a0b0c'), parent: 'A', leads: ['V2', 'I', 'V2', 'V10', 7] }],
  });
  assert.deepEqual(parsed, [
    { code: 'A', vessel: 'LAD', colour: [1, 2, 3], leads: [], parent: null, nameEn: null, nameRu: null },
    { code: 'F', vessel: 'D1', colour: [10, 11, 12], leads: ['I', 'V2'], parent: 'A', nameEn: null, nameRu: null },
  ]);
});

test('parseTerritoryRules reads the supply types and the extra leads, and tolerates a file without them', () => {
  const rules = parseTerritoryRules(territoriesRaw);
  assert.equal(rules.dominance.default, DEFAULT_DOMINANCE);
  assert.deepEqual([...rules.dominance.types.keys()], ['right', 'left']);
  const left = rules.dominance.types.get('left');
  assert.deepEqual([...left.zones], [['POSTERIOR', 'LCX'], ['INFERIOR', 'LCX']]);
  assert.deepEqual([...left.parents], [['PDA', 'LCX'], ['PLB', 'LCX']]);
  assert.ok(left.nameRu && left.nameEn);
  assert.deepEqual([...rules.extraLeads], [['LM', ['aVR']]]);

  for (const bad of ['{', null, 7, {}, { dominance: 5, extraLeads: [] }]) {
    const none = parseTerritoryRules(bad);
    assert.equal(none.dominance.default, null);
    assert.equal(none.dominance.types.size, 0);
    assert.equal(none.extraLeads.size, 0);
  }
  const odd = parseTerritoryRules({ dominance: { default: 'nope', a: { zones: { Z: 'xyz', Y: 'rca' } }, b: 5 }, extraLeads: { xyz: ['I'], lm: ['aVR', 'V12'] } });
  assert.equal(odd.dominance.default, 'a');
  assert.deepEqual([...odd.dominance.types.get('a').zones], [['Y', 'RCA']]);
  assert.deepEqual([...odd.extraLeads], [['LM', ['aVR']]]);
});

test('occlusionEffect gives an artery its zones and leads, and a side branch the smaller area of its own', () => {
  const zones = parseTerritories(territoriesRaw);
  const vessels = parseCoronaries(coronariesRaw);
  const rules = parseTerritoryRules(territoriesRaw);
  const of = (code, dominance = null) => occlusionEffect(zones, vessels, code, rules, dominance);
  assert.deepEqual(codes(of('LAD').zones), ['ANTERIOR', 'ANTEROSEPTAL', 'D1_AREA', 'D2_AREA']);
  assert.deepEqual(of('LAD').affectedLeads, ['V1', 'V2', 'V3', 'V4']);
  assert.deepEqual(codes(of('LCX').zones), ['LATERAL', 'OM1_AREA', 'OM2_AREA']);
  assert.deepEqual(of('LCX').affectedLeads, ['I', 'aVL', 'V5', 'V6']);
  assert.deepEqual(codes(of('RCA').zones), ['AM_AREA', 'INFERIOR', 'PDA_AREA', 'PLB_AREA', 'POSTERIOR', 'RIGHT_VENTRICLE']);
  // the right-sided and the posterior leads come with the right ventricle and the posterior wall
  assert.deepEqual(of('RCA').affectedLeads, ['II', 'III', 'aVF', 'V3R', 'V4R', 'V5R', 'V6R', 'V7', 'V8', 'V9']);
  // the left main: everything the LAD and the circumflex feed, and aVR on top
  assert.equal(of('LM').vessel, 'LM');
  assert.deepEqual(codes(of('LM').zones), [...codes(of('LAD').zones), ...codes(of('LCX').zones)].sort());
  assert.deepEqual(of('LM').affectedLeads, ['I', 'aVR', 'aVL', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6']);

  // a side branch: only its own, smaller area, within the zones of its trunk and with the leads of that
  // area, which are the trunk's (customer, stage 3, question 5: "about the same by the leads")
  for (const [branch, trunk, area] of [['D1', 'LAD', 'D1_AREA'], ['D2', 'LAD', 'D2_AREA'], ['OM1', 'LCX', 'OM1_AREA'],
    ['OM2', 'LCX', 'OM2_AREA'], ['AM', 'RCA', 'AM_AREA'], ['PDA', 'RCA', 'PDA_AREA'], ['PLB', 'RCA', 'PLB_AREA']]) {
    assert.equal(of(branch).vessel, branch);
    assert.deepEqual(codes(of(branch).zones), [area], branch);
    assert.ok(of(branch).zones.every((z) => of(trunk).zones.some((t) => t.code === z.code)), `${branch} lies in what ${trunk} feeds`);
    assert.ok(of(branch).affectedLeads.every((l) => of(trunk).affectedLeads.includes(l)), `${branch} shows leads of ${trunk}`);
  }
  assert.deepEqual(of('D1').affectedLeads, of('LAD').affectedLeads);
  assert.deepEqual(of('OM2').affectedLeads, of('LCX').affectedLeads);
  assert.equal(of('nope'), null);
  assert.deepEqual(zonesOfVessel(zones, vessels, 'S1'), []);

  // a branch with no area of its own shows its parent artery's zones, and a file without leads on its zones
  // gives the artery's own (§5)
  const bare = parseTerritories({ territories: [{ code: 'A', vessel: 'LAD', keyColor: '#010203' }] });
  assert.deepEqual(occlusionEffect(bare, vessels, 'D1'), {
    vessel: 'LAD', zones: bare, affectedLeads: vessels.get('LAD').affectedLeads, vessels, key: 'LAD:A',
  });
});

test('occlusionEffect: with the left type of supply the circumflex feeds the inferior and posterior walls', () => {
  const zones = parseTerritories(territoriesRaw);
  const vessels = parseCoronaries(coronariesRaw);
  const rules = parseTerritoryRules(territoriesRaw);
  const of = (code, dominance) => occlusionEffect(zones, vessels, code, rules, dominance);

  // the file's own (right) type, named or not, and a type nobody knows, change nothing
  for (const same of [null, 'right', 'nope']) {
    assert.deepEqual(of('RCA', same), of('RCA', null), `${same}`);
    assert.deepEqual(of('LCX', same), of('LCX', null), `${same}`);
  }

  // left: the right coronary artery is left with the right ventricle ...
  assert.deepEqual(codes(of('RCA', 'left').zones), ['AM_AREA', 'RIGHT_VENTRICLE']);
  assert.deepEqual(of('RCA', 'left').affectedLeads, ['V3R', 'V4R', 'V5R', 'V6R']);
  // ... and the circumflex has the walls the posterior descending and posterolateral branches reach
  assert.deepEqual(codes(of('LCX', 'left').zones),
    ['INFERIOR', 'LATERAL', 'OM1_AREA', 'OM2_AREA', 'PDA_AREA', 'PLB_AREA', 'POSTERIOR']);
  assert.deepEqual(of('LCX', 'left').affectedLeads, ['I', 'II', 'III', 'aVL', 'aVF', 'V5', 'V6', 'V7', 'V8', 'V9']);
  // the two types together feed every zone exactly once
  for (const type of ['right', 'left']) {
    const fed = ['LAD', 'LCX', 'RCA'].flatMap((a) => codes(of(a, type).zones));
    assert.deepEqual(fed.sort(), codes(zones), `${type}: each zone has one trunk`);
  }
  // PDA and PLB follow their new parent: their areas, and the dark artery tree, come under the circumflex
  assert.deepEqual(codes(of('PDA', 'left').zones), ['PDA_AREA']);
  assert.deepEqual(coronaryLineage(of('PDA', 'left').vessels, 'PDA'), ['PDA', 'LCX', 'LM']);
  assert.deepEqual(coronaryLineage(of('PDA', 'right').vessels, 'PDA'), ['PDA', 'RCA']);
  assert.notEqual(of('RCA', 'left').key, of('RCA', null).key, 'the two types do not share a mask');

  const left = applyDominance(zones, vessels, rules, 'left');
  assert.equal(left.zones.find((z) => z.code === 'INFERIOR').vessel, 'LCX');
  assert.equal(zones.find((z) => z.code === 'INFERIOR').vessel, 'RCA', 'the parsed zones are not touched');
  assert.equal(vessels.get('PDA').parent, 'RCA');
  assert.deepEqual(applyDominance(zones, vessels, null, 'left'), { zones, vessels });
});

test('the leads of a branch in heart.coronaries.json are those of the zones it feeds', () => {
  // A viewer without the zones shows affectedLeads, one with them the leads of the zones: they must agree.
  const vessels = parseCoronaries(coronariesRaw);
  const zones = parseTerritories(territoriesRaw), rules = parseTerritoryRules(territoriesRaw);
  for (const [code, v] of vessels) {
    assert.deepEqual(v.affectedLeads, occlusionEffect(zones, vessels, code, rules, DEFAULT_DOMINANCE).affectedLeads, code);
  }
});

test('TIMI grades: flow in the occluded artery lets less of the infarct develop', () => {
  assert.deepEqual(TIMI_GRADES.map((t) => t.grade), [0, 1, 2, 3]);
  assert.ok(TIMI_GRADES.every((t) => t.nameEn && t.nameRu));
  assert.equal(DEFAULT_TIMI, 0);
  const severities = TIMI_GRADES.map((t) => t.severity);
  assert.equal(severities[0], 1, 'TIMI 0 is a complete occlusion');
  assert.equal(severities[3], 0, 'TIMI 3 is normal flow: nothing develops');
  assert.deepEqual([...severities].sort((a, b) => b - a), severities, 'more flow, less infarct');
  assert.equal(timiGrade('2'), 2);
  assert.equal(timiGrade(1), 1);
  for (const bad of [4, -1, 1.5, 'x', '', null, undefined, NaN]) assert.equal(timiGrade(bad), DEFAULT_TIMI, `${bad}`);
  assert.equal(timiSeverity('3'), 0);
  assert.equal(timiSeverity('nope'), 1);
});

test('an infarct that develops step by step is held back by the flow left in the artery', () => {
  const driver = Object.assign(Object.create(HeartModelDriver.prototype), { uInfarctProgress: { value: 0 }, last: null });
  driver.setInfarctProgress(0.6);
  near(driver.uInfarctProgress.value, 0.6); // nothing applied yet: an artery without flow
  driver.last = resolveViewState({ hasInfarct: true, hasTerritories: true }, { infarct: 0, timi: 2 });
  for (const p of [0.2, 0.7, 1]) {
    driver.setInfarctProgress(p);
    near(driver.uInfarctProgress.value, p * timiSeverity(2));
    near(driver.last.infarct, p);
    near(driver.last.infarctShown, p * timiSeverity(2));
  }
});

test('buildZoneMask picks the pixels of the asked colours, softenMask only blurs their border', () => {
  const colours = [[0, 0, 0], [255, 0, 0], [254, 1, 0], [0, 255, 0]];
  const data = Uint8Array.from(colours.flatMap((c) => [...c, 255]));
  assert.deepEqual([...buildZoneMask({ data, width: 4, height: 1 }, [[255, 0, 0]])], [0, 255, 255, 0]);
  assert.deepEqual([...buildZoneMask({ data, width: 4, height: 1 }, [[0, 255, 0], [255, 0, 0]])], [0, 255, 255, 255]);

  const mask = new Uint8Array(9 * 9);
  for (let y = 0; y < 9; y++) mask.fill(255, y * 9, y * 9 + 5);
  const soft = softenMask(mask, 9, 9, 1);
  assert.deepEqual([...soft.subarray(36, 45)], [255, 255, 255, 255, 170, 85, 0, 0, 0]);
  assert.deepEqual(softenMask(mask, 9, 9, 0), mask);
});

test('heart.territories.png puts each zone where the anatomy pins say the wall is', () => {
  const zones = parseTerritories(territoriesRaw);
  const atlas = territoryAtlas();
  const points = [];
  for (const mesh of glb.meshes.filter((m) => ['outer', 'coronary'].includes(classifyMesh(m.name)))) {
    const [part] = meshWorldParts(mesh.name);
    const uv = readAccessor(mesh.primitives[0].attributes.TEXCOORD_0);
    for (let i = 0; i < part.positions.length / 3; i++) {
      points.push({ at: transformPoint(part.matrix, ...part.positions.subarray(i * 3, i * 3 + 3)), u: uv[i * 2], v: uv[i * 2 + 1] });
    }
  }
  const zoneAt = ({ u, v }) => {
    const x = Math.min(atlas.width - 1, Math.floor(u * atlas.width));
    const y = Math.min(atlas.height - 1, Math.floor(v * atlas.height));
    const o = (y * atlas.width + x) * atlas.channels;
    const hit = zones.find((z) => z.colour.every((c, k) => c === atlas.data[o + k]));
    return hit ? hit.parent ?? hit.code : null;   // the area around a side branch counts as its parent zone
  };
  const expected = {
    apex: 'ANTERIOR', lad: 'ANTEROSEPTAL', lcx: 'LATERAL', left_ventricle: 'LATERAL', right_ventricle: 'RIGHT_VENTRICLE',
    left_atrium: null, right_atrium: null, aorta: null, pulmonary_trunk: null, svc: null, ivc: null, pulmonary_veins: null,
  };
  const anchors = parseAnatomyAnchors(anatomyRaw);
  for (const [key, zone] of Object.entries(expected)) {
    const { position } = anchors.get(key);
    const distance = (p) => Math.hypot(...p.at.map((c, k) => c - position[k]));
    const nearest = points.reduce((best, p) => (distance(p) < distance(best) ? p : best));
    assert.equal(zoneAt(nearest), zone, key);
  }
});

/** The zone (its parent zone for the area around a side branch) of every vertex of a mesh, from the atlas. */
function zonesOfMesh(meshName) {
  const zones = parseTerritories(territoriesRaw);
  const atlas = territoryAtlas();
  const mesh = glb.meshes.find((m) => m.name === meshName);
  const uv = readAccessor(mesh.primitives[0].attributes.TEXCOORD_0);
  const out = [];
  for (let i = 0; i < uv.length / 2; i++) {
    const x = Math.min(atlas.width - 1, Math.floor(uv[i * 2] * atlas.width));
    const y = Math.min(atlas.height - 1, Math.floor(uv[i * 2 + 1] * atlas.height));
    const o = (y * atlas.width + x) * atlas.channels;
    const hit = zones.find((z) => z.colour.every((c, k) => c === atlas.data[o + k]));
    out.push(hit ? hit.parent ?? hit.code : null);
  }
  return out;
}

test('the posterior wall is the basal back of the left ventricle, above the inferior wall', () => {
  const centre = (code) => {
    const sums = [0, 0, 0];
    let n = 0;
    for (const mesh of glb.meshes.filter((m) => classifyMesh(m.name) === 'outer' && m.name === 'heart_real_myocardium')) {
      const [part] = meshWorldParts(mesh.name);
      const at = zonesOfMesh(mesh.name);
      for (let i = 0; i < at.length; i++) {
        if (at[i] !== code) continue;
        transformPoint(part.matrix, ...part.positions.subarray(i * 3, i * 3 + 3)).forEach((c, k) => { sums[k] += c; });
        n++;
      }
    }
    assert.ok(n > 40, `${code}: ${n} vertices`);
    return sums.map((v) => v / n);
  };
  const posterior = centre('POSTERIOR'), inferior = centre('INFERIOR'), lateral = centre('LATERAL');
  assert.ok(posterior[2] < 0, 'the posterior wall faces the back (-Z)');
  assert.ok(posterior[1] > inferior[1], 'posterobasal: nearer the base (+Y) than the inferior wall');
  assert.ok(posterior[0] > 0 && lateral[0] > 0, 'both on the left side of the heart (+X)');
});

test('the first diagonal branch of the model stops inside the LAD zones (customer, stage 3, question 3)', () => {
  const at = zonesOfMesh('coro_D1_1');
  // where it springs from the left main the tube is above the ventricles, in no zone; the rest is the LAD's
  const outside = at.filter((z) => z !== null && !['ANTEROSEPTAL', 'ANTERIOR'].includes(z));
  assert.ok(outside.length <= 0.01 * at.length, `${outside.length} of ${at.length} vertices of D1 lie in ${[...new Set(outside)]}`);
  assert.ok(at.filter((z) => z === null).length <= 0.12 * at.length);
  // the second diagonal branch keeps to the LAD's zones as well
  const second = zonesOfMesh('coro_D2_1');
  const off = second.filter((z) => z !== null && !['ANTEROSEPTAL', 'ANTERIOR'].includes(z)).length;
  assert.ok(off <= 0.03 * second.length, `coro_D2_1: ${off} of ${second.length} vertices outside the LAD zones`);
});

test('heart.glb honours the trims of heart.build.json: nothing of a trimmed branch lies beyond its plane', () => {
  const trims = JSON.parse(readFileSync(here('../source/heart.build.json'), 'utf8')).coronaries?.trims ?? [];
  assert.ok(trims.length > 0);
  for (const { code, at, toward } of trims) {
    const normal = toward.map((v, k) => v - at[k]);
    const length = Math.hypot(...normal);
    const meshes = glb.meshes.filter((m) => m.name.startsWith(`coro_${code}_`));
    assert.ok(meshes.length > 0, `the model has no coro_${code}_* mesh`);
    for (const mesh of meshes) {
      const [part] = meshWorldParts(mesh.name);
      const faces = readAccessor(mesh.primitives[0].indices);
      for (let f = 0; f < faces.length; f += 3) {
        const centre = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          const p = transformPoint(part.matrix, ...part.positions.subarray(faces[f + k] * 3, faces[f + k] * 3 + 3));
          for (let c = 0; c < 3; c++) centre[c] += p[c] / 3;
        }
        const beyond = centre.reduce((sum, v, c) => sum + (v - at[c]) * normal[c], 0) / length;
        assert.ok(beyond <= 1e-6, `${mesh.name}: a face lies ${(beyond * 1000).toFixed(2)} mm beyond the plane of its trim`);
      }
    }
  }
});

test('an area around a side branch is smaller than the zones of its trunk, and a branch area never leaves them', () => {
  const zones = parseTerritories(territoriesRaw);
  const vessels = parseCoronaries(coronariesRaw);
  const rules = parseTerritoryRules(territoriesRaw);
  const atlas = territoryAtlas();
  const size = (code) => {
    const mask = buildZoneMask(atlas, occlusionEffect(zones, vessels, code, rules).zones.map((z) => z.colour));
    return mask.reduce((n, v) => n + (v ? 1 : 0), 0);
  };
  for (const [branch, trunk] of [['D1', 'LAD'], ['D2', 'LAD'], ['OM1', 'LCX'], ['OM2', 'LCX'], ['AM', 'RCA'], ['PDA', 'RCA'], ['PLB', 'RCA']]) {
    const [small, large] = [size(branch), size(trunk)];
    assert.ok(small > 1000, `${branch}: its area is only ${small} pixels`);
    assert.ok(small < 0.6 * large, `${branch}: ${small} pixels against ${large} for ${trunk}`);
  }
});

test('resolveViewState: with an atlas the infarct comes from an artery, the LAD until another is picked', () => {
  const caps = { hasAuthoredCutaway: true, hasTerritories: true };
  assert.equal(resolveViewState(caps, {}).occluded, 'LAD');
  assert.equal(resolveViewState(caps, { occluded: 'rca' }).occluded, 'RCA');
  assert.equal(resolveViewState(caps, { occluded: 'nope' }).occluded, 'LAD');
  assert.equal(resolveViewState({}, { occluded: 'RCA' }).occluded, null);
  assert.equal(resolveViewState(caps, { territories: true }).territories, true);
  assert.equal(resolveViewState(caps, { territories: true, cutaway: true }).territories, false);
  assert.equal(resolveViewState({}, { territories: true }).territories, false);
});

test('resolveViewState: the supply type and the TIMI flow, and how much of the infarct they let show', () => {
  const caps = { hasAuthoredCutaway: true, hasTerritories: true, dominanceTypes: ['right', 'left'], defaultDominance: 'right' };
  assert.equal(resolveViewState(caps, {}).dominance, 'right');
  assert.equal(resolveViewState(caps, { dominance: 'left' }).dominance, 'left');
  assert.equal(resolveViewState(caps, { dominance: 'nope' }).dominance, 'right');
  assert.equal(resolveViewState({ hasTerritories: true }, { dominance: 'left' }).dominance, null);
  assert.equal(resolveViewState({}, { dominance: 'left' }).dominance, null);

  const shown = (state) => resolveViewState({ ...caps, hasInfarct: true }, { infarct: 0.8, ...state });
  assert.equal(shown({}).timi, 0);
  assert.equal(shown({}).infarctShown, 0.8, 'complete occlusion: the whole infarct');
  assert.equal(shown({ timi: 2 }).timi, 2);
  near(shown({ timi: 2 }).infarctShown, 0.4);
  assert.equal(shown({ timi: 3 }).infarctShown, 0, 'normal flow: nothing develops');
  assert.equal(shown({ timi: 3 }).infarct, 0.8, 'the slider itself is not touched');
  assert.equal(shown({ timi: 9 }).timi, DEFAULT_TIMI);
  // without territories there is no artery to have flow in
  assert.equal(resolveViewState({ hasInfarct: true }, { infarct: 0.8, timi: 3 }).infarctShown, 0.8);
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

/** Arrival times (ms) and world positions of the vertices of a cond_* mesh of heart.glb. */
function conductionVertices(name, nodes = normalizeConductionNodes(conductionRaw)) {
  const prim = glb.meshes.find((m) => m.name === name).primitives[0];
  const uv = readAccessor(prim.attributes.TEXCOORD_0);
  const [part] = meshWorldParts(name);
  const points = [];
  for (let i = 0; i < part.positions.length; i += 3) points.push(transformPoint(part.matrix, ...part.positions.subarray(i, i + 3)));
  return { points, times: conductionArrivals(Array.from({ length: points.length }, (_, i) => uv[i * 2]), nodes) };
}
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('resolveConductionNodes: places from the locators, heart.conduction.json overrides them', () => {
  const locators = Object.fromEntries(['apex', 'sa', 'av'].map((key, i) => [key, [i, 0, 0]]));
  const plain = resolveConductionNodes(locators, null);
  assert.deepEqual(plain.map((n) => [n.key, n.arrivalMs]), [['sa', 0], ['av', 100], ['apex', 245]], 'times of the template');
  assert.equal(plain[0].labelRu, 'СА-узел');
  const moved = resolveConductionNodes(locators, [{ key: 'av', anchor: [9, 9, 9], arrivalMs: 120 }]);
  assert.deepEqual(moved.map((n) => [n.key, n.anchor[0], n.arrivalMs]), [['sa', 1, 0], ['av', 9, 120], ['apex', 0, 245]]);
  assert.deepEqual(resolveConductionNodes({}, conductionRaw), normalizeConductionNodes(conductionRaw), 'a model without locators');
  assert.deepEqual(resolveConductionNodes(null, null), []);
});

test('resolveViewState shows the conduction system where the view is about it or looks into the heart', () => {
  const caps = { hasConduction: true, hasConductionMeshes: true, hasAuthoredCutaway: true, hasScaffold: true };
  const shown = (state, c = caps) => resolveViewState(c, state).showConduction;
  assert.equal(shown({ mode: 'conduction' }), true);
  assert.equal(shown({ mode: 'anatomy', cutaway: true }), true);
  assert.equal(shown({ mode: 'acs', xray: true }), true);
  assert.equal(shown({ mode: 'anatomy', pathwayGlyph: true }), true);
  assert.equal(shown({ mode: 'anatomy' }), false);
  assert.equal(shown({ mode: 'leads', leadsScheme: true }), false);
  assert.equal(shown({ mode: 'conduction' }, { hasConduction: true }), false, 'a model without cond_* meshes');
});

test('conductionArrivals reads the arrival time of a vertex from U, between the stages', () => {
  const times = [...conductionArrivals([0, 1 / 6, 2 / 6, 2.5 / 6, 1, 1.2, -1])];
  [0, 60, 100, 135, 245, 245, 0].forEach((ms, i) => near(times[i], ms, 1e-3));
  near(conductionArrivals([2 / 6], [{ key: 'av', arrivalMs: 130 }])[0], 130, 1e-3); // heart.conduction.json decides
});

test('the nodes of heart.conduction.json are the locators of heart.glb and lie on the parts they name', () => {
  const nodes = new Map(normalizeConductionNodes(conductionRaw).map((n) => [n.key, n]));
  const locators = glb.nodes.filter((n) => n.name?.startsWith(CONDUCTION_LOCATOR_PREFIX));
  assert.equal(locators.length, 7);
  for (const l of locators) {
    const node = nodes.get(l.name.slice(CONDUCTION_LOCATOR_PREFIX.length));
    assert.ok(distance(l.translation, node.anchor) < 1e-5, `${l.name} differs from heart.conduction.json`);
  }
  const parts = {
    sa: ['cond_sa_node'], atria: ['cond_internodal_1'], av: ['cond_av_node'], his: ['cond_his'],
    bundles: ['cond_his', 'cond_bundle_right', 'cond_bundle_left'], purkinje: ['cond_bundle_right', 'cond_bundle_left'], apex: ['cond_purkinje_left'],
  };
  for (const [key, names] of Object.entries(parts)) {
    const d = Math.min(...names.flatMap((n) => conductionVertices(n).points.map((p) => distance(p, nodes.get(key).anchor))));
    assert.ok(d < 0.0025, `${key} is ${(d * 1000).toFixed(1)} mm from ${names}`);
  }
  // The SA node belongs to the right atrium, below the superior vena cava (the old file had it left of the aorta).
  const pins = parseAnatomyAnchors(anatomyRaw);
  const sa = nodes.get('sa').anchor, svc = pins.get('svc').position;
  assert.ok(sa[0] < -0.02 && sa[1] < svc[1] && distance(sa, svc) < 0.04, 'the SA node is not by the superior vena cava');
});

test('the impulse runs through the cond_* meshes of heart.glb in order and without a jump', () => {
  const range = (name) => { const { times } = conductionVertices(name); return [Math.min(...times), Math.max(...times)]; };
  const expected = {
    cond_sa_node: [0, 0], cond_internodal_1: [0, 100], cond_internodal_2: [0, 100], cond_av_node: [100, 170], cond_his: [170, 190],
    cond_bundle_right: [190, 210], cond_bundle_left: [190, 210],
  };
  for (const [name, [from, to]] of Object.entries(expected)) {
    const [a, b] = range(name);
    assert.ok(Math.abs(a - from) < 1 && Math.abs(b - to) < 1, `${name}: ${a.toFixed(0)}-${b.toFixed(0)} ms, expected ${from}-${to}`);
  }
  for (const side of ['right', 'left']) {
    near(range(`cond_purkinje_${side}`)[0], 210, 0.5);
    const [from, to] = range(`cond_purkinje_${side}_net`);
    assert.ok(from >= 190 && to <= 245.01, `the ${side} network: ${from}-${to} ms`); // some of it leaves the bundles
  }
  assert.ok(Math.max(...['right', 'left'].flatMap((s) => [range(`cond_purkinje_${s}`)[1], range(`cond_purkinje_${s}_net`)[1]])) > 244);
});

test('solveChambers: the wave does not cross from the atria to the ventricles, only their own seeds light them', () => {
  // a strip of 21 x 2 points, 1 mm apart; the right half is ventricle
  const positions = [], triangles = [];
  for (let i = 0; i <= 20; i++) positions.push(i, 0, 0, i, 1, 0);
  for (let i = 0; i < 20; i++) triangles.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  const { mesh } = SurfaceMesh.weld(new Float32Array(positions), new Int32Array(triangles), 1e-4);
  const at = (x) => mesh.nearestVertex([x, 0, 0]);
  const ventricular = Uint8Array.from({ length: mesh.vertexCount }, (_, i) => (mesh.positions[i * 3] > 10.5 ? 1 : 0));
  const seeds = { atria: [{ vertexIndex: at(0), timeOffsetMs: 0 }], ventricles: [{ vertexIndex: at(20), timeOffsetMs: 210 }] };
  const time = solveChambers(mesh, { ...seeds, ventricular });
  near(time[at(10)], 10, 1e-3);
  near(time[at(20)], 210, 1e-3);
  near(time[at(11)], 219, 1e-3); // 1 mm from a lit atrium, and still the last to light
  const blocked = Uint8Array.from({ length: mesh.vertexCount }, (_, i) => (mesh.positions[i * 3] === 15 ? 1 : 0));
  assert.equal(solveChambers(mesh, { ...seeds, ventricular, blocked })[at(15)], Infinity, 'scar stays dark');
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

test('conductionStageAt names the stage the impulse is in, so the caption agrees with the glow and the ECG', () => {
  const nodes = normalizeConductionNodes(conductionRaw);
  const { qrsOffMs } = buildEcgTiming(75, nodes);
  const at = (ms) => conductionStageAt(nodes, ms, qrsOffMs);
  assert.deepEqual([0, 59, 60, 100, 169, 170, 190, 210, 244, 245, 299].map(at),
    ['sa', 'sa', 'atria', 'av', 'av', 'his', 'bundles', 'purkinje', 'purkinje', 'apex', 'apex']);
  assert.equal(at(qrsOffMs), null);
  assert.equal(conductionStageAt([], 10), null);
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

// ----------------------------------------------------------------------------- heartbeat

const buildConfig = JSON.parse(readFileSync(here('../source/heart.build.json'), 'utf8'));

/** [{ name, rest, atrial, ventricular, indices }] of every mesh that beats: flat xyz at rest and the two moves. */
const beatingMeshes = () => glb.meshes.filter((m) => m.primitives[0].targets).map((m) => {
  const [prim] = m.primitives;
  const [atrial, ventricular] = prim.targets.map((t) => readAccessor(t.POSITION));
  return { name: m.name, rest: readAccessor(prim.attributes.POSITION), atrial, ventricular, indices: readAccessor(prim.indices) };
});

test('beatClipPosition plays the clip as it is at 75 bpm, without a jump at any heart rate', () => {
  for (let t = 0; t < 800; t += 5) near(beatClipPosition(t, 800), t / 800, 1e-9);
  for (const bpm of [40, 60, 75, 100, 130, 180]) {
    const cycle = 60000 / bpm;
    let last = beatClipPosition(0, cycle);
    for (let t = 0.5; t <= cycle; t += 0.5) {
      const now = beatClipPosition(Math.min(t, cycle - 1e-9), cycle);
      const step = (now - last + 1) % 1; // the clip is a loop
      assert.ok(step >= 0 && step < 0.02, `${bpm} bpm, ${t} ms: the clip jumps by ${step.toFixed(3)}`);
      last = now;
    }
    near((beatClipPosition(0, cycle) - last + 1) % 1, 0, 0.01);
  }
});

test('the contractions start when the impulse arrives, at every heart rate', () => {
  const clip = (ms) => ms / BEAT_CLIP.cycleMs;
  const nodes = normalizeConductionNodes(conductionRaw);
  const arrival = (key) => nodes.find((n) => n.key === key).arrivalMs;
  assert.equal(BEAT_CLIP.atrialMs, arrival('atria'));
  assert.equal(BEAT_CLIP.ventricularMs, arrival('apex'));
  for (const bpm of [40, 75, 120, 180]) {
    near(beatClipPosition(BEAT_CLIP.atrialMs, 60000 / bpm), clip(BEAT_CLIP.atrialMs), 1e-9);
    near(beatClipPosition(BEAT_CLIP.ventricularMs, 60000 / bpm), clip(BEAT_CLIP.ventricularMs), 1e-9);
  }
});

test('BEAT_CLIP is the timing heart.glb was built with, and the ventricles are smallest near the end of the T wave', () => {
  const { cycle_ms: cycleMs, phases_ms: phases } = buildConfig.beat;
  assert.deepEqual(BEAT_CLIP, {
    cycleMs, atrialMs: phases.atrial_systole[0], ventricularMs: phases.ventricular_systole[0], endMs: phases.ventricular_systole[2],
  });
  const [clip] = glb.animations;
  for (const { input, output } of clip.samplers) {
    const times = readAccessor(input), weights = readAccessor(output);
    near(times.at(-1), cycleMs / 1000, 1e-4);
    let peak = 0;
    times.forEach((s, i) => {
      const ms = s * 1000, [atrial, ventricular] = weights.slice(i * 2, i * 2 + 2);
      if (ms <= BEAT_CLIP.atrialMs) near(atrial, 0);
      if (ms <= BEAT_CLIP.ventricularMs || ms >= BEAT_CLIP.endMs) near(ventricular, 0);
      if (ventricular > weights[peak * 2 + 1]) peak = i;
    });
    const tEnd = buildEcgTiming(75, normalizeConductionNodes(conductionRaw)).tEndMs;
    assert.ok(Math.abs(times[peak] * 1000 - tEnd) < 50, `smallest at ${times[peak] * 1000} ms, the T wave ends at ${tEnd} ms`);
  }
});

test('the layers of the heart move as one: the arteries, veins and fibres stay on the muscle', () => {
  const meshes = beatingMeshes();
  // [muscle, what lies on it, how near to count as on it, how far it may come apart]. The vessels lie on the
  // outer surface. Parts of the conduction system run inside the wall, which stretches as it thickens, so
  // only the fibres right on its surface are compared; they follow the wall along the middle of the tube
  // (beat.py), which is up to 0.8 mm from its side.
  for (const [skin, layers, on, limit] of [
    ['heart_real_myocardium', /^(coro_|heart_real_veins)/, 0.0015, 0.0012],
    ['heart_cutaway_myocardium', /^cond_/, 0.0005, 0.0008],
  ]) {
    let compared = 0;
    const muscle = meshes.find((m) => m.name === skin);
    const nearest = nearestPointFinder(muscle.rest);
    for (const layer of meshes.filter((m) => layers.test(m.name))) {
      for (let i = 0; i < layer.rest.length / 3; i += 5) {
        const p = [0, 1, 2].map((c) => layer.rest[i * 3 + c]);
        const at = nearest(...p);
        const gap = Math.hypot(...p.map((v, c) => v - muscle.rest[at * 3 + c]));
        if (gap > on) continue; // not on the surface here
        compared++;
        for (const key of ['atrial', 'ventricular']) {
          const apart = Math.hypot(...[0, 1, 2].map((c) => layer[key][i * 3 + c] - muscle[key][at * 3 + c]));
          assert.ok(apart < limit, `${layer.name} comes ${(apart * 1000).toFixed(1)} mm apart from ${skin} (${key})`);
        }
      }
    }
    assert.ok(compared > 500, `only ${compared} points compared with ${skin}`);
  }
});

test('in systole the apex and the great vessels stay, the valve plane comes down to the apex, the heart gets smaller', () => {
  const skin = beatingMeshes().find((m) => m.name === 'heart_real_myocardium');
  const { base, apex } = buildConfig.territories.axis;
  const axis = base.map((v, i) => apex[i] - v), length = Math.hypot(...axis);
  const nearest = nearestPointFinder(skin.rest);
  const move = (key, p) => { const k = nearest(...p) * 3; return [0, 1, 2].map((c) => skin[key][k + c] * 1000); };
  const pins = parseAnatomyAnchors(anatomyRaw);
  const size = (key, pin) => Math.hypot(...move(key, pins.get(pin).position));

  assert.ok(size('ventricular', 'apex') < 1.5, 'the apex moves');
  for (const pin of ['svc', 'ivc', 'pulmonary_veins']) assert.ok(size('ventricular', pin) < 0.5, `${pin} moves`);
  for (const groove of buildConfig.territories.av_groove) {
    const down = move('ventricular', groove).reduce((sum, v, i) => sum + (v * axis[i]) / length, 0);
    assert.ok(down > 2 && down < 10, `the groove at ${groove} comes down by ${down.toFixed(1)} mm`);
  }
  assert.ok(size('atrial', 'right_atrium') > 2 && size('atrial', 'left_atrium') > 1.5, 'the atria do not contract');
  assert.ok(size('atrial', 'left_ventricle') < 1 && size('atrial', 'apex') < 0.5, 'the ventricles contract with the atria');

  const volume = (key) => {
    const at = (i) => [0, 1, 2].map((c) => skin.rest[i * 3 + c] + (key ? skin[key][i * 3 + c] : 0));
    let sum = 0;
    for (let i = 0; i < skin.indices.length; i += 3) {
      const [a, b, c] = [at(skin.indices[i]), at(skin.indices[i + 1]), at(skin.indices[i + 2])];
      sum += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
    return Math.abs(sum / 6);
  };
  const shrink = 1 - volume('ventricular') / volume();
  assert.ok(shrink > 0.05 && shrink < 0.12, `the outer volume shrinks by ${(shrink * 100).toFixed(1)} %`);
});

test('in systole the free wall of the left ventricle thickens by 30-45 %, as in a healthy heart', () => {
  const meshes = beatingMeshes();
  const outer = meshes.find((m) => m.name === 'heart_real_myocardium');
  const inner = meshes.find((m) => m.name === 'heart_cutaway_myocardium'); // the outer skin has no inside
  const { chambers } = buildConfig.beat.ventricles;
  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => a.map((v) => v / Math.hypot(...a));
  const along = (a, dir, t) => a.map((v, i) => v + dir[i] * t);
  const toLine = (p, { from, to }) => {
    const ab = sub(to, from), t = Math.min(1, Math.max(0, dot(sub(p, from), ab) / dot(ab, ab)));
    return Math.hypot(...sub(p, along(from, ab, t)));
  };
  /** Where the ray meets the mesh at rest, nearest first: [{ t, at: that place in systole }]. */
  const hits = (mesh, o, dir) => {
    const out = [];
    const at = (array, i) => [array[i * 3], array[i * 3 + 1], array[i * 3 + 2]];
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const v = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      const [a, b, c] = v.map((k) => at(mesh.rest, k));
      const e1 = sub(b, a), e2 = sub(c, a), h = cross(dir, e2), det = dot(e1, h);
      if (Math.abs(det) < 1e-15) continue;
      const s = sub(o, a), q = cross(s, e1), w1 = dot(s, h) / det, w2 = dot(dir, q) / det, t = dot(e2, q) / det;
      if (w1 < 0 || w2 < 0 || w1 + w2 > 1 || t <= 0) continue;
      const moves = v.map((k) => at(mesh.ventricular, k));
      out.push({ t, at: along(o, dir, t).map((x, c2) => x + moves[0][c2] * (1 - w1 - w2) + moves[1][c2] * w1 + moves[2][c2] * w2) });
    }
    return out.sort((x, y) => x.t - y.t);
  };
  const left = chambers.find((c) => c.what === 'left ventricle'), right = chambers.filter((c) => c !== left);
  const { base, apex } = buildConfig.territories.axis;
  const axis = unit(sub(apex, base)), side = unit(cross(axis, [0, 1, 0])), up = cross(axis, side);
  const thickening = [];
  for (const t of [0.2, 0.35, 0.5]) {
    const middle = along(left.from, sub(left.to, left.from), t);
    for (let deg = 0; deg < 360; deg += 20) {
      const a = (deg * Math.PI) / 180;
      const dir = side.map((v, i) => v * Math.cos(a) + up[i] * Math.sin(a));
      const [out] = hits(outer, middle, dir);
      // away from the right ventricle, where the cutaway still has the wall
      if (!out || Math.min(...right.map((c) => toLine(along(middle, dir, out.t), c))) < 0.022) continue;
      const wall = hits(inner, middle, dir).filter((x) => x.t < out.t - 0.006 && x.t > out.t - 0.018 && x.t < 0.022).at(-1);
      if (wall) thickening.push(Math.hypot(...sub(out.at, wall.at)) / (out.t - wall.t) - 1);
    }
  }
  const mean = thickening.reduce((s, v) => s + v, 0) / thickening.length;
  assert.ok(thickening.length > 10, `only ${thickening.length} places on the wall`);
  assert.ok(mean > 0.3 && mean < 0.45, `the wall thickens by ${(mean * 100).toFixed(0)} % (${thickening.length} places)`);
});

test('resolveViewState: the heart beats unless it is switched off, and only with a clip', () => {
  assert.equal(resolveViewState({ hasBeatClip: true }, {}).beat, true);
  assert.equal(resolveViewState({ hasBeatClip: true }, { beat: false }).beat, false);
  assert.equal(resolveViewState({}, { beat: true }).beat, false);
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

test('computeCutawayViewDirection looks into the opening of the cutaway skin of heart.glb', () => {
  const wholeSkin = [...roleWorldParts('outer'), ...roleWorldParts('coronary')]; // as the driver takes it
  // as HeartModelDriver.cutawaySurfaceMeshes(): the artist's conduction network was part of that skin
  const network = conductionNames.filter((n) => !n.endsWith(CONDUCTION_NET_SUFFIX)).flatMap(meshWorldParts);
  const dir = computeCutawayViewDirection(wholeSkin, [...roleWorldParts('cutaway'), ...network], 0.001);
  assert.ok(dir, 'the cutaway skin should differ from the outer skin by a removed wall');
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

test('the real cutaway skin of heart.glb welds and solves eikonal wavefront quickly', () => {
  const halfMesh = glb.meshes.find((m) => classifyMesh(m.name) === 'cutaway');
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

test('nearestPointFinder agrees with a brute-force search', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const points = Float32Array.from({ length: 300 * 3 }, random);
  const find = nearestPointFinder(points);
  const squared = (i, x, y, z) => (points[i * 3] - x) ** 2 + (points[i * 3 + 1] - y) ** 2 + (points[i * 3 + 2] - z) ** 2;
  for (let q = 0; q < 200; q++) {
    const [x, y, z] = [random() * 1.4 - 0.2, random(), random()]; // some beyond either end of the x sweep
    let best = 0;
    for (let i = 1; i < 300; i++) if (squared(i, x, y, z) < squared(best, x, y, z)) best = i;
    assert.equal(find(x, y, z), best, `query ${q}`);
  }
  assert.equal(nearestPointFinder([])(0, 0, 0), -1);
});

/**
 * The driver's own wavefront solve on the whole skin of heart.glb, with just enough of Three.js
 * stood in for it. Returns the meshes (in wholeSkinMeshes() order) and solve(meshes, infarct).
 */
function wholeSkinSolver(maskPixels = null, { conduction = false } = {}) {
  class Vector3 {
    fromBufferAttribute(a, i) { [this.x, this.y, this.z] = a.at(i); return this; }
    applyMatrix4(m) { [this.x, this.y, this.z] = transformPoint(m.elements, this.x, this.y, this.z); return this; }
  }
  const attribute = (array, size) => ({
    count: array.length / size,
    at: (i) => array.subarray(i * size, i * size + size),
    getX: (i) => array[i * size],
    getY: (i) => array[i * size + 1],
  });
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  const meshes = ['outer', 'coronary'].flatMap((role) => glb.meshes.filter((m) => classifyMesh(m.name) === role)).map((m) => {
    const [part, ...rest] = meshWorldParts(m.name);
    assert.equal(rest.length, 0, `${m.name} is one part`);
    const world = [];
    for (let i = 0; i < part.positions.length; i += 3) {
      const p = transformPoint(part.matrix, ...part.positions.subarray(i, i + 3));
      p.forEach((v, k) => { low[k] = Math.min(low[k], v); high[k] = Math.max(high[k], v); });
      world.push(Float32Array.from(p));
    }
    return {
      name: m.name,
      world,
      matrixWorld: { elements: part.matrix },
      geometry: {
        attributes: {
          position: attribute(part.positions, 3),
          uv: attribute(readAccessor(m.primitives[0].attributes.TEXCOORD_0), 2),
        },
        index: { array: part.indices },
      },
    };
  });
  const mask = decodePng(readFileSync(here('../heart.mask.png')));
  const driver = Object.assign(Object.create(HeartModelDriver.prototype), {
    THREE: { Vector3 },
    root: { updateMatrixWorld() {} },
    infarctMeshes: new Set(meshes),
    maskPixels: maskPixels ?? { ...mask, data: mask.data.filter((_, i) => i % mask.channels === 0) },
    conductionNodes: normalizeConductionNodes(conductionRaw),
    heartMaxDim: Math.max(...high.map((v, k) => v - low[k])),
  });
  if (conduction) {
    const outer = meshes.filter((m) => classifyMesh(m.name) === 'outer');
    driver.meshesByRole = {
      outer,
      conduction: conductionNames.map((name) => {
        const [part] = meshWorldParts(name);
        return {
          name,
          matrixWorld: { elements: part.matrix },
          geometry: { attributes: { position: attribute(part.positions, 3), arrival: attribute(conductionVertices(name).times, 1) } },
        };
      }),
    };
    driver.territoryZones = parseTerritories(territoriesRaw);
    driver.territoryPixels = territoryAtlas();
  }
  return { meshes, solve: (list, infarct) => driver._solveWavefrontFor(list, infarct, 'propagation') };
}

test('the coronary arteries and veins of heart.glb take the wave with the muscle under them, healthy and infarcted', () => {
  const { meshes, solve } = wholeSkinSolver();
  const vessels = meshes.filter((m) => m.name !== 'heart_real_myocardium');
  assert.deepEqual(vessels.map((m) => m.name).sort(), [...branchNames, 'heart_real_veins'].sort());
  const healthy = solve(meshes, 0).meshTimes;
  const { meshTimes: infarcted, streamlines } = solve(meshes, 1);

  // The muscle under each vessel vertex, searched the slow way: the nearest vertex of the myocardium
  // that the wave reaches on the healthy heart.
  const muscle = meshes.find((m) => m.name === 'heart_real_myocardium');
  const reached = [...muscle.world.keys()].filter((i) => Number.isFinite(healthy.get(muscle)[i]));
  const under = new Map(vessels.map((vessel) => [vessel, vessel.world.map(([x, y, z]) => {
    let best = -1, bestSq = Infinity;
    for (const i of reached) {
      const p = muscle.world[i];
      const d = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2;
      if (d < bestSq) { bestSq = d; best = i; }
    }
    return best;
  })]));

  let dark = 0;
  for (const vessel of vessels) {
    for (const [label, times] of [['healthy', healthy], ['infarcted', infarcted]]) {
      const expected = Float32Array.from(under.get(vessel), (i) => times.get(muscle)[i]);
      assert.deepEqual(times.get(vessel), expected, `${vessel.name}, ${label}`);
    }
    assert.ok(healthy.get(vessel).every(Number.isFinite), `${vessel.name} lights all over on the healthy heart`);
    dark += infarcted.get(vessel).filter((t) => !Number.isFinite(t)).length;
  }
  assert.ok(dark > 0, 'vessels over the scar stay dark');

  // The vessels are no part of the surface the wave runs on, so they cannot change the muscle's times.
  assert.deepEqual(infarcted.get(muscle), solve([muscle], 1).meshTimes.get(muscle));

  // Nor do the streamlines close up for it: the muscle gets its share of the 5000, not all of them.
  const share = muscle.world.length / meshes.reduce((sum, m) => sum + m.world.length, 0);
  const segments = streamlines.activation.length / 2;
  assert.ok(segments > 0 && segments < 5000 * share * 1.2, `${segments} streamlines`);
});

test('an infarct from the occluded artery blocks the wave in that artery\'s territory', () => {
  const zones = parseTerritories(territoriesRaw);
  const vessels = parseCoronaries(coronariesRaw);
  const atlas = territoryAtlas();
  const maskOf = (code) => ({
    width: atlas.width,
    height: atlas.height,
    data: buildZoneMask(atlas, occlusionEffect(zones, vessels, code).zones.map((z) => z.colour)),
  });
  const dark = Object.fromEntries(['LAD', 'RCA'].map((code) => {
    const { meshes, solve } = wholeSkinSolver(maskOf(code));
    const muscle = meshes.find((m) => m.name === 'heart_real_myocardium');
    const healthy = solve([muscle], 0).meshTimes.get(muscle);
    const times = solve([muscle], 1).meshTimes.get(muscle);
    return [code, new Set([...times.keys()].filter((i) => Number.isFinite(healthy[i]) && !Number.isFinite(times[i])))];
  }));
  assert.ok(dark.LAD.size > 100 && dark.RCA.size > 100, `blocked vertices: LAD ${dark.LAD.size}, RCA ${dark.RCA.size}`);
  const both = [...dark.LAD].filter((i) => dark.RCA.has(i)).length;
  assert.ok(both < 0.05 * Math.min(dark.LAD.size, dark.RCA.size), `${both} vertices dark for both arteries`);
});

test('the wave over heart.glb: atria in the P wave, ventricles in the QRS from the apex to the base', () => {
  const { meshes, solve } = wholeSkinSolver(null, { conduction: true });
  const muscle = meshes.find((m) => m.name === 'heart_real_myocardium');
  const times = solve(meshes, 0).meshTimes.get(muscle);
  const pins = parseAnatomyAnchors(anatomyRaw);
  const at = (key) => {
    const target = pins.get(key).position;
    let best = -1, bestD = Infinity;
    muscle.world.forEach((p, i) => { const d = distance(p, target); if (d < bestD) { bestD = d; best = i; } });
    return times[best];
  };
  for (const key of ['right_atrium', 'left_atrium']) assert.ok(at(key) > 20 && at(key) < 100, `${key} lights at ${at(key)} ms`);
  const timing = buildEcgTiming(75, normalizeConductionNodes(conductionRaw));
  for (const key of ['right_ventricle', 'left_ventricle', 'apex']) {
    assert.ok(at(key) >= timing.qrsOnMs && at(key) <= timing.qrsOffMs, `${key} lights at ${at(key)} ms, the QRS is ${timing.qrsOnMs}-${timing.qrsOffMs}`);
  }
  assert.ok(at('apex') < at('left_ventricle') && at('left_ventricle') < at('lcx'), 'apex, free wall, then the base by the circumflex');
  assert.ok(times.filter((t) => !Number.isFinite(t)).length < 0.01 * times.length, 'hardly anything stays dark');
});
