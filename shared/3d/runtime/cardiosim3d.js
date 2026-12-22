// CardioSimulator 3D heart model runtime: how the viewer turns model assets and simulator/UI state
// into the 3D scene of shared/3d/heart.glb and its optional sidecars.
//
//   classifyMesh(name)             pure: mesh name -> outer | cutaway | silhouette | leads | coronary | conduction
//   leadSetOfMesh(name)            pure: leads_* mesh name -> standard | extra (V3R-V6R, V7-V9) | nehb (D, A, I)
//   parseManifest(json)            pure: heart.manifest.json -> model, titles, default view, file names
//   parseTerritories(json)         pure: heart.territories.json -> supply zones (key colour, artery, leads, names)
//   parseTerritoryRules(json)      pure: the same file's supply types (right / balanced / left) and extra leads
//   parseInterior(json)            pure: the same file's points inside the heart, which the atlas cannot show
//   occlusionEffect(...)           pure: occluded artery (and supply type) -> its supply zones and affected ECG leads
//   TIMI_GRADES / timiSeverity     pure: flow in the occluded artery -> how much of the infarct develops
//   buildZoneMask / softenMask     pure: territory atlas pixels -> infarct mask of those zones
//   parseAnatomyAnchors(json)      pure: heart.anatomy.json -> Map of anchors (position + skin)
//   normalizeConductionNodes(raw)  pure: heart.conduction.json -> sorted clinical stages
//   resolveConductionNodes(...)    pure: cond_node_* locators of the model + heart.conduction.json -> stages
//   conductionArrivals(u, nodes)   pure: U of a cond_* mesh -> when the impulse reaches each vertex, ms
//   solveChambers(...)             pure: depolarization of atria and ventricles, joined only by the His bundle
//   sampleConduction(nodes, tMs)   pure: travelling depolarization pulse position + active stage
//   buildEcgTiming / ecgSampleAt   pure: conduction-anchored synthetic ECG waveform (periodic)
//   beatClipPosition               pure: moment of the cycle -> place in the heartbeat clip, at any heart rate
//   infarctReach / beatAmplitude   pure: where and how far the infarcted muscle stops contracting
//   SurfaceMesh / solveEikonal     pure: welded surface graph + Fast Marching eikonal wavefront solver
//   computeCutawayViewDirection    pure: whole + cutaway skin geometry -> camera direction into the opening
//   resolveViewState(caps, state)  pure: viewer inputs -> skin, scaffold, cutaway, xray, wavefront intent
//   HeartModelDriver               applies that to a loaded glTF with Three.js
//
// Mirrors the MatrSimLabor shared/3d/runtime/ convention: THREE is passed into HeartModelDriver so
// the host page decides how Three.js is loaded (import map, bundle, WebView2 resources).
// Contract: Docs/asset-spec-3d-heart.md and Win/src/CardioSimulator.App/Controls/Heart3DDialog*.cs.

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// --------------------------------------------------------------------------- mesh classification

export const NON_HEART_TOKENS = ['silhouette', 'human', 'ecg', 'lead', 'axes', 'text'];
export const SILHOUETTE_TOKENS = ['silhouette', 'human', 'body', 'torso', 'mannequin'];
export const CUTAWAY_SKIN_TOKENS = ['_half', 'half_', 'cutaway', 'cross_section', 'crosssection', 'heart_edu', '_edu'];

/**
 * Classifies a mesh name into its anatomical/viewer role, matching Heart3DDialog.IsolateHeart()
 * and asset-spec-3d-heart.md §4.1.
 * Returns one of: 'silhouette' | 'leads' | 'cutaway' | 'coronary' | 'conduction' | 'outer'.
 */
export function classifyMesh(name) {
  const n = (name ?? '').toLowerCase();
  if (n.startsWith('scaffold_') || SILHOUETTE_TOKENS.some((t) => n.includes(t))) return 'silhouette';
  if (n.startsWith('leads_') || NON_HEART_TOKENS.some((t) => n.includes(t))) return 'leads';
  if (n.startsWith('coro_')) return 'coronary';
  if (n.startsWith('cond_')) return 'conduction';
  if (CUTAWAY_SKIN_TOKENS.some((t) => n.includes(t))) return 'cutaway';
  return 'outer';
}

/**
 * Which set of leads a leads_* mesh belongs to: 'standard' (the twelve, always part of the scheme), 'extra'
 * (leads_*_extra: V3R-V6R and V7-V9) or 'nehb' (leads_*_nehb: D, A, I). The last two show on request only.
 */
export function leadSetOfMesh(name) {
  return /_(extra|nehb)$/i.exec(name ?? '')?.[1].toLowerCase() ?? 'standard';
}

// --------------------------------------------------------------------------- coronary arteries

/** The branch codes of asset-spec §5. */
export const CORONARY_CODES = ['LM', 'LAD', 'D1', 'D2', 'S1', 'LCX', 'OM1', 'OM2', 'RCA', 'AM', 'PDA', 'PLB'];

/** 'LAD' for the mesh coro_LAD_2 (§4.1 `coro_<CODE>_*`), null for any other name. */
export function coronaryCodeOfMesh(name) {
  const code = /^coro_([a-z0-9]+)(?:_|$)/i.exec(name ?? '')?.[1].toUpperCase();
  return CORONARY_CODES.includes(code) ? code : null;
}

/**
 * Pure: heart.coronaries.json (§5, object or JSON text) -> Map<code, { code, parent, territory,
 * nameEn, nameRu, affectedLeads }>. Unknown codes and repeats are skipped; anything else that is
 * missing or malformed comes out as null or an empty list.
 */
export function parseCoronaries(raw) {
  const result = new Map();
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return result; }
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.vessels)) return result;
  const text = (v) => (typeof v === 'string' && v.trim() ? v : null);
  const codeOf = (v) => (typeof v === 'string' && CORONARY_CODES.includes(v.toUpperCase()) ? v.toUpperCase() : null);
  for (const entry of data.vessels) {
    const code = codeOf(entry?.code);
    if (!code || result.has(code)) continue;
    result.set(code, {
      code,
      parent: codeOf(entry.parent),
      territory: text(entry.territory),
      nameEn: text(entry.name_en),
      nameRu: text(entry.name_ru),
      affectedLeads: Array.isArray(entry.affectedLeads) ? entry.affectedLeads.filter((l) => typeof l === 'string') : [],
    });
  }
  return result;
}

/** The branch and the branches it comes from, nearest first: ['D1', 'LAD', 'LM']. */
export function coronaryLineage(vessels, code) {
  const out = [];
  for (let c = code; c && !out.includes(c); c = vessels.get(c)?.parent) out.push(c);
  return out;
}

// --------------------------------------------------------------------------- supply territories

/** The artery an infarct starts from until another is chosen. */
export const DEFAULT_OCCLUDED = 'LAD';

/**
 * The ECG leads the sidecars name (§5, §6), in the order a list of them is shown: the twelve standard
 * ones, the right-sided chest leads V3R–V6R and the posterior ones V7–V9.
 */
export const ECG_LEADS = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6',
  'V3R', 'V4R', 'V5R', 'V6R', 'V7', 'V8', 'V9'];

/** Leads without repeats or names the viewer does not know, in the order of ECG_LEADS. */
const sortedLeads = (leads) => [...new Set(Array.isArray(leads) ? leads : [])]
  .filter((l) => ECG_LEADS.includes(l))
  .sort((a, b) => ECG_LEADS.indexOf(a) - ECG_LEADS.indexOf(b));

const rgbOfHex = (v) => {
  const hex = typeof v === 'string' ? /^#?([0-9a-f]{6})$/i.exec(v.trim())?.[1] : null;
  return hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) : null;
};

/**
 * Pure: heart.territories.json (§6, object or JSON text) -> [{ code, vessel, colour: [r, g, b], leads,
 * parent, nameEn, nameRu }]. Entries without a code, a §5 vessel or a key colour of their own (black is
 * "no zone") are skipped. A zone with a `parent` is the smaller area around a side branch, drawn in a
 * shade of the colour of its parent zone; the others are the zones proper.
 */
export function parseTerritories(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return []; }
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.territories)) return [];
  const text = (v) => (typeof v === 'string' && v.trim() ? v : null);
  const out = [];
  const taken = new Set(['0,0,0']);
  for (const entry of data.territories) {
    const code = text(entry?.code);
    const vessel = text(entry?.vessel)?.toUpperCase();
    const colour = rgbOfHex(entry?.keyColor);
    if (!code || !colour || !CORONARY_CODES.includes(vessel)) continue;
    if (taken.has(colour.join()) || out.some((z) => z.code === code)) continue;
    taken.add(colour.join());
    out.push({
      code, vessel, colour, leads: sortedLeads(entry.leads), parent: text(entry.parent),
      nameEn: text(entry.name_en), nameRu: text(entry.name_ru),
    });
  }
  return out;
}

/** The type of coronary supply the zones are given for until another is picked (§6 `dominance`). */
export const DEFAULT_DOMINANCE = 'right';

/**
 * Pure: the rules of heart.territories.json that are not zones -> { dominance, extraLeads }.
 * `dominance` is { default, types: Map<id, { id, nameEn, nameRu, zones, parents }> }: how the feeding
 * artery of zones (`zones`: zone code -> artery) and the parent of side branches (`parents`: branch ->
 * artery) differ from the file's usual (right) type. `extraLeads` is Map<artery, leads> shown on top of
 * the leads of the zones, for an artery that feeds muscle through others (the left main: aVR).
 */
export function parseTerritoryRules(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { data = null; }
  }
  const rules = { dominance: { default: null, types: new Map() }, extraLeads: new Map() };
  if (!data || typeof data !== 'object') return rules;
  const text = (v) => (typeof v === 'string' && v.trim() ? v : null);
  const codeOf = (v) => (typeof v === 'string' && CORONARY_CODES.includes(v.toUpperCase()) ? v.toUpperCase() : null);
  const table = (obj, keyOf) => {
    const out = new Map();
    for (const [key, value] of Object.entries(obj && typeof obj === 'object' ? obj : {})) {
      const artery = codeOf(value);
      const name = keyOf(key);
      if (artery && name) out.set(name, artery);
    }
    return out;
  };
  const types = data.dominance && typeof data.dominance === 'object' ? data.dominance : {};
  for (const [id, entry] of Object.entries(types)) {
    if (id === 'default' || !entry || typeof entry !== 'object') continue;
    rules.dominance.types.set(id, {
      id,
      nameEn: text(entry.name_en),
      nameRu: text(entry.name_ru),
      zones: table(entry.zones, (k) => text(k)),
      parents: table(entry.parents, codeOf),
    });
  }
  rules.dominance.default = rules.dominance.types.has(types.default) ? types.default : [...rules.dominance.types.keys()][0] ?? null;
  for (const [key, leads] of Object.entries(data.extraLeads && typeof data.extraLeads === 'object' ? data.extraLeads : {})) {
    if (codeOf(key)) rules.extraLeads.set(codeOf(key), sortedLeads(leads));
  }
  return rules;
}

/**
 * Pure: the `interior` of heart.territories.json -> [{ code, position: [x, y, z] }]: places deep inside the
 * heart, which the atlas of its outer surface cannot hold, and the zone or branch area each belongs to: the
 * middle of the septum, and the inner walls of the atria and great vessels, with a code of no zone. Empty
 * for a file without it.
 */
export function parseInterior(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return []; }
  }
  const out = [];
  const zones = data?.interior && typeof data.interior === 'object' ? data.interior : {};
  for (const [code, places] of Object.entries(zones)) {
    for (const p of Array.isArray(places) ? places : []) {
      if (Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) out.push({ code, position: [...p] });
    }
  }
  return out;
}

/**
 * Pure: the zones and branches as they are for the supply type `type` -> { zones, vessels }. The type the
 * file is given for (its default) and an unknown one change nothing.
 */
export function applyDominance(zones, vessels, rules, type) {
  const spec = type && type !== rules?.dominance.default ? rules?.dominance.types.get(type) : null;
  if (!spec) return { zones, vessels };
  const changed = new Map(vessels);
  for (const [code, parent] of spec.parents) {
    if (changed.has(code)) changed.set(code, { ...changed.get(code), parent });
  }
  return {
    zones: zones.map((z) => (spec.zones.has(z.code) ? { ...z, vessel: spec.zones.get(z.code) } : z)),
    vessels: changed,
  };
}

/** The zones fed through `code`: its own and those of the branches coming off it (LM: LAD's and LCX's). */
export function zonesOfVessel(zones, vessels, code) {
  return zones.filter((z) => coronaryLineage(vessels, z.vessel).includes(code));
}

/**
 * Pure: what an occlusion of the branch `code` shows -> { vessel, zones, affectedLeads, vessels, key }, or
 * null. A side branch that has an area of its own (D1) shows that area, and one that has none shows its
 * parent artery's zones: `vessel` says whose they are. The leads are those of the zones shown, and any
 * the rules add for the artery, so the dark area and the leads agree; a file without leads on its zones
 * gives the artery's own (§5). `rules` and `dominance` (see parseTerritoryRules) pick the supply type;
 * `vessels` is the branch map as that type makes it, and `key` names what is shown, for caches.
 */
export function occlusionEffect(zones, vessels, code, rules = null, dominance = null) {
  const adjusted = applyDominance(zones, vessels, rules, dominance);
  for (const vessel of coronaryLineage(adjusted.vessels, code)) {
    const own = zonesOfVessel(adjusted.zones, adjusted.vessels, vessel);
    if (!own.length) continue;
    const leads = sortedLeads([...own.flatMap((z) => z.leads), ...(rules?.extraLeads.get(vessel) ?? [])]);
    return {
      vessel,
      zones: own,
      affectedLeads: leads.length ? leads : vessels.get(vessel)?.affectedLeads ?? [],
      vessels: adjusted.vessels,
      key: `${vessel}:${own.map((z) => z.code).join(',')}`,
    };
  }
  return null;
}

// --------------------------------------------------------------------------- flow in the occluded artery (TIMI)

/**
 * TIMI flow grades of the occluded artery: how much of the muscle behind it still gets blood, as the
 * share of the infarct that develops (`severity`: 1 darkens the whole zone, 0 nothing). The shares are the
 * viewer's own teaching scale, not a measurement.
 */
export const TIMI_GRADES = [
  { grade: 0, severity: 1, nameEn: 'TIMI 0 — no flow (complete occlusion)', nameRu: 'TIMI 0 — кровотока нет (полная окклюзия)' },
  { grade: 1, severity: 0.85, nameEn: 'TIMI 1 — contrast penetrates, no perfusion', nameRu: 'TIMI 1 — контраст проникает, перфузии нет' },
  { grade: 2, severity: 0.5, nameEn: 'TIMI 2 — partial (slow) perfusion', nameRu: 'TIMI 2 — частичная (замедленная) перфузия' },
  { grade: 3, severity: 0, nameEn: 'TIMI 3 — normal flow', nameRu: 'TIMI 3 — кровоток нормальный' },
];

/** Complete occlusion until another grade is picked. */
export const DEFAULT_TIMI = 0;

/** The TIMI grade asked for (a number or numeric text), or DEFAULT_TIMI for anything else. */
export function timiGrade(value) {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return TIMI_GRADES.some((t) => t.grade === n) ? n : DEFAULT_TIMI;
}

/** How much of the infarct a TIMI grade lets develop, 0..1. */
export const timiSeverity = (grade) => TIMI_GRADES.find((t) => t.grade === timiGrade(grade)).severity;

/**
 * Pure: the pixels of the territory atlas ({ data, width, height }, RGBA or `channels` per pixel) that
 * carry one of `colours` -> a grayscale mask, 255 inside. A shade of 2 either way still counts, for
 * decoders that round.
 */
export function buildZoneMask(atlas, colours) {
  const { data, width, height } = atlas;
  const channels = atlas.channels ?? 4;
  const mask = new Uint8Array(width * height);
  for (let i = 0, o = 0; i < mask.length; i++, o += channels) {
    const r = data[o], g = data[o + 1], b = data[o + 2];
    if (!(r | g | b)) continue;
    for (const c of colours) {
      if (Math.abs(r - c[0]) <= 2 && Math.abs(g - c[1]) <= 2 && Math.abs(b - c[2]) <= 2) {
        mask[i] = 255;
        break;
      }
    }
  }
  return mask;
}

/** Pure: a soft border for the necrosis, a box blur of `radius` pixels. The atlas itself stays flat. */
export function softenMask(mask, width, height, radius) {
  const size = 2 * radius + 1;
  const pass = (src, count, length, step, stride) => {
    const out = new Uint8Array(src.length);
    for (let line = 0; line < count; line++) {
      const first = line * stride;
      const at = (i) => src[first + clamp(i, 0, length - 1) * step];
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += at(i);
      for (let i = 0; i < length; i++) {
        out[first + i * step] = Math.round(sum / size);
        sum += at(i + radius + 1) - at(i - radius);
      }
    }
    return out;
  };
  if (radius < 1) return mask.slice();
  return pass(pass(mask, height, width, 1, width), width, height, width, 1);
}

// --------------------------------------------------------------------------- views

/** Model axes per asset-spec-3d-heart.md §4: +Z anterior, +Y base, +X subject's left. */
export const VIEW_DIRECTIONS = {
  anterior: [0, 0, 1],
  posterior: [0, 0, -1],
  left: [1, 0, 0],
  right: [-1, 0, 0],
  superior: [0, 1, 0],
  inferior: [0, -1, 0],
};

/** The Nehb leads are a triangle that lies on edge from the front: their view looks from the left and above. */
export const NEHB_VIEW_DIRECTION = [0.62, 0.5, 0.6];

export function upForViewDirection(dir) {
  return Math.abs(dir[1]) > 0.97 ? [0, 0, dir[1] > 0 ? -1 : 1] : [0, 1, 0];
}

// --------------------------------------------------------------------------- package manifest

/**
 * The files a heart.manifest.json `files` map can name (asset-spec §10), each with its conventional
 * names (§3) in the order a viewer tries them when the manifest leaves the key out or is missing.
 * The build (tools/blender/cardiosim_heart/manifest.py) writes the same keys.
 */
export const MANIFEST_FILE_KEYS = {
  anatomy: ['heart.anatomy.json'],
  conduction: ['heart.conduction.json'],
  hotspots: ['heart.hotspots.json'],
  healthy: ['heart.healthy.jpg', 'heart.healthy.jpeg', 'heart.healthy.png'],
  infarct: ['heart.infarct.jpg', 'heart.infarct.jpeg', 'heart.infarct.png'],
  mask: ['heart.mask.png'],
  territoryAtlas: ['heart.territories.png'],
  territories: ['heart.territories.json'],
  coronaries: ['heart.coronaries.json'],
  ecg: ['heart.ecg.json'],
  hypertrophy: ['heart.hypertrophy.json'],
  layers: ['heart.layers.json'],
  strings: ['heart.strings.json'],
};

/** Views a manifest may open with (`defaultView`): the camera presets plus the leads scheme. */
export const MANIFEST_VIEWS = [...Object.keys(VIEW_DIRECTIONS), 'leads'];

const isPlainFileName = (v) => typeof v === 'string' && v.length > 0 && !/[\\/]/.test(v) && v !== '.' && v !== '..';

/**
 * Pure: heart.manifest.json (object or JSON text) -> { version, model, titleRu, titleEn, defaultView,
 * files }, or null when it is not a version-1 manifest. Every file is a plain name in the manifest's
 * own folder (asset-spec §3: all files lie side by side); `model` defaults to heart.glb, and `files`
 * keeps only known keys (MANIFEST_FILE_KEYS) with plain names.
 */
export function parseManifest(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return null; }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.version !== 1) return null;
  const model = data.model ?? 'heart.glb';
  if (!isPlainFileName(model)) return null;
  const files = {};
  if (data.files && typeof data.files === 'object' && !Array.isArray(data.files)) {
    for (const [key, name] of Object.entries(data.files)) {
      if (Object.hasOwn(MANIFEST_FILE_KEYS, key) && isPlainFileName(name)) files[key] = name;
    }
  }
  const text = (v) => (typeof v === 'string' && v.trim() ? v : null);
  return {
    version: 1,
    model,
    titleRu: text(data.titleRu),
    titleEn: text(data.titleEn),
    defaultView: MANIFEST_VIEWS.includes(data.defaultView) ? data.defaultView : null,
    files,
  };
}

// --------------------------------------------------------------------------- cut presets

export const CONDUCTION_CUT_ORDER = ['ventricles', 'center', 'purkinje'];
export const ANATOMICAL_CUT_ORDER = ['coronal', 'sagittal', 'axial'];

/**
 * Anatomical section presets for inspecting cardiac conduction in 3D:
 *  - ventricles: transverse short-axis cut across the mid-ventricles (RV + LV + septum)
 *  - center:     central four-chamber cutaway (authored cutaway skin heart_cutaway_* when present, else coronal plane)
 *  - purkinje:   oblique apical/subendocardial cut passing directly through the Purkinje fibers anchor
 */
export const CONDUCTION_CUT_PRESETS = {
  ventricles: {
    key: 'ventricles',
    name: { en: 'Ventricles', ru: 'По желудочкам' },
    useAuthoredCutaway: false,
    normal: [0, -1, 0],
    viewDir: [0.16, 0.78, 0.60],
  },
  center: {
    key: 'center',
    name: { en: 'Center', ru: 'По центру' },
    useAuthoredCutaway: true,
    normal: [0, 0, -1],
    viewDir: [0, 0, 1],
  },
  purkinje: {
    key: 'purkinje',
    name: { en: 'Purkinje fibers', ru: 'По волокнам Пуркинье' },
    useAuthoredCutaway: false,
    normal: [-0.42, -0.45, -0.79],
    viewDir: [0.42, 0.45, 0.79],
  },
};

/**
 * Standard anatomical section planes for general 3D inspection (all use interactive runtime clip):
 *  - coronal:  frontal plane (front-to-back along Z)
 *  - sagittal: left-to-right plane (along X)
 *  - axial:    transverse/horizontal plane (top-to-bottom along Y)
 */
export const ANATOMICAL_CUT_PRESETS = {
  coronal: {
    key: 'coronal',
    name: { en: 'Coronal', ru: 'Фронтальный' },
    useAuthoredCutaway: false,
    normal: [0, 0, -1],
    viewDir: [0, 0, 1],
  },
  sagittal: {
    key: 'sagittal',
    name: { en: 'Sagittal', ru: 'Сагиттальный' },
    useAuthoredCutaway: false,
    normal: [-1, 0, 0],
    viewDir: [1, 0, 0],
  },
  axial: {
    key: 'axial',
    name: { en: 'Axial', ru: 'Аксиальный' },
    useAuthoredCutaway: false,
    normal: [0, -1, 0],
    viewDir: [0, 0.85, 0.52],
  },
};

export const CUT_PRESETS = {
  ...CONDUCTION_CUT_PRESETS,
  ...ANATOMICAL_CUT_PRESETS,
};

/**
 * Pure: computes the world-space clipping plane and default slider position for a cut preset.
 * Three.js Plane keeps points where dot(normal, p) + constant >= 0.
 * If cutPosition is null/undefined, uses the preset's anatomically anchored defaultCutPosition.
 */
export function computeCutPlaneSpec(presetId, boxMin, boxMax, conductionNodes = [], cutPosition = null) {
  const preset = CUT_PRESETS[presetId] ?? CUT_PRESETS.center;
  const nLen = Math.hypot(preset.normal[0], preset.normal[1], preset.normal[2]) || 1;
  const nx = preset.normal[0] / nLen;
  const ny = preset.normal[1] / nLen;
  const nz = preset.normal[2] / nLen;

  let near = Infinity;
  let far = -Infinity;
  for (let i = 0; i < 8; i++) {
    const x = (i & 1) ? boxMax[0] : boxMin[0];
    const y = (i & 2) ? boxMax[1] : boxMin[1];
    const z = (i & 4) ? boxMax[2] : boxMin[2];
    const d = nx * x + ny * y + nz * z;
    if (d < near) near = d;
    if (d > far) far = d;
  }
  const span = Math.max(far - near, 1e-6);
  const cx = (boxMin[0] + boxMax[0]) * 0.5;
  const cy = (boxMin[1] + boxMax[1]) * 0.5;
  const cz = (boxMin[2] + boxMax[2]) * 0.5;

  const findNode = (key) => conductionNodes.find((n) => n.key === key)?.anchor ?? null;
  let anchor;
  if (preset.key === 'ventricles') {
    const bundles = findNode('bundles');
    const his = findNode('his');
    if (bundles && his) {
      anchor = [
        bundles[0] * 0.75 + his[0] * 0.25,
        bundles[1] * 0.75 + his[1] * 0.25,
        bundles[2] * 0.75 + his[2] * 0.25,
      ];
    } else if (bundles) {
      anchor = bundles;
    } else {
      anchor = [cx, boxMin[1] + 0.35 * (boxMax[1] - boxMin[1]), cz];
    }
  } else if (preset.key === 'purkinje') {
    const purkinje = findNode('purkinje');
    anchor = purkinje ?? [
      boxMin[0] + 0.65 * (boxMax[0] - boxMin[0]),
      boxMin[1] + 0.18 * (boxMax[1] - boxMin[1]),
      cz,
    ];
  } else {
    anchor = [cx, cy, cz];
  }

  const anchorProj = nx * anchor[0] + ny * anchor[1] + nz * anchor[2];
  const defaultCutPosition = clamp((anchorProj - near) / span, 0.05, 0.95);
  const pos = cutPosition === null || cutPosition === undefined ? defaultCutPosition : clamp(cutPosition, 0, 1);
  const margin = span * 1e-3;
  const depth = (near - margin) + pos * (span + 2 * margin);

  return {
    preset: preset.key,
    normal: [nx, ny, nz],
    constant: -depth,
    defaultCutPosition,
    viewDir: [...preset.viewDir],
  };
}

// --------------------------------------------------------------------------- authored cutaway view

/**
 * Pure: area-weighted centroid of one or more triangle-mesh surfaces.
 * parts: [{ positions: xyz array, indices?: triangle index array (non-indexed if absent),
 *           matrix?: 16-element column-major transform applied to positions (Three.js / glTF order) }]
 * Returns { centroid: [x, y, z], area }, or null when the surfaces have no area.
 */
export function areaWeightedCentroid(parts) {
  let sx = 0, sy = 0, sz = 0, total = 0;
  for (const { positions, indices = null, matrix = null } of parts) {
    const p = positions;
    const m = matrix;
    const at = (v, out) => {
      const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
      if (m) {
        out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
        out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      } else {
        out[0] = x; out[1] = y; out[2] = z;
      }
    };
    const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
    const triCount = Math.floor((indices ? indices.length : p.length / 3) / 3);
    for (let t = 0; t < triCount; t++) {
      at(indices ? indices[t * 3] : t * 3, a);
      at(indices ? indices[t * 3 + 1] : t * 3 + 1, b);
      at(indices ? indices[t * 3 + 2] : t * 3 + 2, c);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      const area = 0.5 * Math.hypot(cx, cy, cz);
      if (!(area > 0)) continue;
      sx += area * (a[0] + b[0] + c[0]) / 3;
      sy += area * (a[1] + b[1] + c[1]) / 3;
      sz += area * (a[2] + b[2] + c[2]) / 3;
      total += area;
    }
  }
  if (!(total > 0)) return null;
  return { centroid: [sx / total, sy / total, sz / total], area: total };
}

/**
 * Pure: the camera direction that looks into the opening of an authored cutaway skin
 * (port of Heart3DDialog.ComputeCutawayViewDirection).
 *
 * The cutaway skin (heart_cutaway_*) is the whole skin with its wall removed on one side, so its
 * area-weighted centroid sits away from that side compared with the whole skin's (heart_real_*). The offset
 * from the cutaway centroid to the whole-skin centroid therefore points at the opening. It is derived
 * from geometry rather than hard-coded so a re-authored cutaway still frames correctly; for the
 * current heart.glb it is about (0.83, 0.38, 0.40), versus (0, 0, 1) for the anterior view.
 *
 * wholeParts / cutawayParts: as for areaWeightedCentroid. Returns a unit [x, y, z], or null when
 * either skin has no area or the centroids are closer than minOffset (no usable opening).
 */
export function computeCutawayViewDirection(wholeParts, cutawayParts, minOffset = 0) {
  const whole = areaWeightedCentroid(wholeParts);
  const cut = areaWeightedCentroid(cutawayParts);
  if (!whole || !cut) return null;
  const d = [0, 1, 2].map((i) => whole.centroid[i] - cut.centroid[i]);
  const len = Math.hypot(d[0], d[1], d[2]);
  if (!(len > 0) || len < minOffset) return null;
  return d.map((v) => v / len);
}

// --------------------------------------------------------------------------- anatomy catalog & anchors

const s = (key, en, ru, latin, abbrEn, abbrRu, view, interior, noteEn, noteRu) => ({
  key,
  name: { en, ru },
  latin: latin || null,
  abbr: abbrEn ? { en: abbrEn, ru: abbrRu || abbrEn } : null,
  view,
  interior,
  note: { en: noteEn, ru: noteRu },
});

/** Reference catalog mirroring CardioSimulator.Core/Domain/HeartAnatomy.cs. */
export const ANATOMY_GROUPS = [
  {
    key: 'overview',
    name: { en: 'Overview', ru: 'Общие сведения' },
    structures: [
      s('heart', 'Heart', 'Сердце', 'Cor', null, null, 'anterior', false,
        'Four-chamber muscular pump in the middle mediastinum; ~2/3 lies left of the midline. ECG leads view its walls from 12 directions.',
        'Четырёхкамерный мышечный насос в среднем средостении; около 2/3 лежит слева от срединной линии. 12 отведений ЭКГ смотрят на стенки с разных направлений.'),
      s('heart_base', 'Base of the heart', 'Основание сердца', 'Basis cordis', null, null, 'posterior', false,
        'Posterior-superior aspect formed mainly by the left atrium and great-vessel roots. Posterior MI mirrors in V1–V3 and elevates ST in V7–V9.',
        'Задневерхняя часть, образованная в основном левым предсердием и корнями магистральных сосудов. Задний ИМ проявляется зеркально в V1–V3 и подъёмом ST в V7–V9.'),
      s('apex', 'Apex of the heart', 'Верхушка сердца', 'Apex cordis', null, null, 'anterior', false,
        'Formed by the left ventricle; points forwards, downwards and left (5th ICS). V4 sits roughly over the apex; LAD occlusion raises ST in V3–V6.',
        'Образована левым желудочком; направлена вперёд, вниз и влево (5-е межреберье). V4 примерно над верхушкой; окклюзия ПМЖВ даёт подъём ST в V3–V6.'),
      s('circulation', 'Blood flow & cycle', 'Кровоток и цикл', null, null, null, 'anterior', false,
        'RA → RV → lungs → LA → LV → aorta. P = atrial depolarization, QRS = ventricular depolarization, T = ventricular repolarization.',
        'ПП → ПЖ → лёгкие → ЛП → ЛЖ → аорта. P — деполяризация предсердий, QRS — желудочков, T — реполяризация желудочков.'),
    ],
  },
  {
    key: 'chambers',
    name: { en: 'Chambers & septa', ru: 'Камеры и перегородки' },
    structures: [
      s('right_atrium', 'Right atrium', 'Правое предсердие', 'Atrium dextrum', 'RA', 'ПП', 'anterior', false,
        'Receives SVC, IVC and coronary sinus; houses SA and AV nodes. Forms the first half of the P wave (P pulmonale ≥ 2.5 mm in II, III, aVF).',
        'Принимает ВПВ, НПВ и венечный синус; содержит СА- и АВ-узлы. Формирует начало зубца P (P pulmonale ≥ 2,5 мм во II, III, aVF).'),
      s('right_ventricle', 'Right ventricle', 'Правый желудочек', 'Ventriculus dexter', 'RV', 'ПЖ', 'anterior', false,
        'Most anterior chamber behind the sternum; pumps into the pulmonary circulation. Faced by V1–V2 and right-sided leads V3R–V4R.',
        'Самая передняя камера за грудиной; качает кровь в малый круг. На него смотрят V1–V2 и правые грудные V3R–V4R.'),
      s('left_atrium', 'Left atrium', 'Левое предсердие', 'Atrium sinistrum', 'LA', 'ЛП', 'posterior', false,
        'Most posterior chamber receiving four pulmonary veins. Forms the terminal P wave (P mitrale ≥ 120 ms, notched in II, deep negative terminal P in V1).',
        'Самая задняя камера, принимает четыре лёгочные вены. Формирует конец P (P mitrale ≥ 120 мс, двугорбый во II, глубокая отрицательная фаза в V1).'),
      s('left_ventricle', 'Left ventricle', 'Левый желудочек', 'Ventriculus sinister', 'LV', 'ЛЖ', 'left', false,
        'Main systemic pump (wall 8–12 mm); dominates the QRS complex. Walls: septal V1–V2, anterior V3–V4, lateral I/aVL/V5–V6, inferior II/III/aVF.',
        'Главный насос большого круга (стенка 8–12 мм); определяет QRS. Стенки: перегородка V1–V2, передняя V3–V4, боковая I/aVL/V5–V6, нижняя II/III/aVF.'),
      s('interatrial_septum', 'Interatrial septum', 'Межпредсердная перегородка', 'Septum interatriale', 'IAS', 'МПП', 'anterior', true,
        'Thin septum between the atria bearing the fossa ovalis. Secundum ASD often shows incomplete RBBB with right axis deviation.',
        'Тонкая перегородка между предсердиями с овальной ямкой. Вторичный ДМПП часто даёт неполную БПНПГ с отклонением оси вправо.'),
      s('interventricular_septum', 'Interventricular septum', 'Межжелудочковая перегородка', 'Septum interventriculare', 'IVS', 'МЖП', 'anterior', true,
        'Carries the bundle of His and bundle branches; depolarizes left-to-right (small septal q in I, aVL, V5–V6). Anterior 2/3 supplied by LAD.',
        'Несёт пучок Гиса и его ножки; возбуждается слева направо (малый септальный q в I, aVL, V5–V6). Передние 2/3 питает ПМЖВ.'),
    ],
  },
  {
    key: 'valves',
    name: { en: 'Valves', ru: 'Клапаны' },
    structures: [
      s('tricuspid_valve', 'Tricuspid valve', 'Трёхстворчатый клапан', 'Valva tricuspidalis', 'TV', 'ТК', 'anterior', true,
        'Three leaflets between RA and RV; septal leaflet borders the triangle of Koch next to the AV node and His bundle.',
        'Три створки между ПП и ПЖ; септальная створка граничит с треугольником Коха рядом с АВ-узлом и пучком Гиса.'),
      s('pulmonary_valve', 'Pulmonary valve', 'Клапан лёгочного ствола', 'Valva trunci pulmonalis', 'PV', 'КЛС', 'anterior', true,
        'Three semilunar cusps at the RV outflow tract; closure gives P2 of S2. Stenosis loads the RV (tall R in V1, RAD).',
        'Три полулунные заслонки выносящего тракта ПЖ; закрытие даёт P2 II тона. Стеноз перегружает ПЖ (высокий R в V1, отклонение оси вправо).'),
      s('mitral_valve', 'Mitral valve', 'Митральный клапан', 'Valva mitralis', 'MV', 'МК', 'anterior', true,
        'Two leaflets between LA and LV; closure is the main component of S1. Stenosis causes P mitrale and atrial fibrillation.',
        'Две створки между ЛП и ЛЖ; закрытие — основа I тона. Стеноз даёт P mitrale и фибрилляцию предсердий.'),
      s('aortic_valve', 'Aortic valve', 'Аортальный клапан', 'Valva aortae', 'AV', 'АК', 'anterior', true,
        'Three semilunar cusps with the sinuses of Valsalva (coronary ostia) behind them; lies next to the His bundle.',
        'Три полулунные заслонки с синусами Вальсальвы (устья коронаров) за ними; расположен рядом с пучком Гиса.'),
      s('papillary_muscles', 'Papillary muscles & chordae', 'Сосочковые мышцы и хорды', 'Musculi papillares', null, null, 'anterior', true,
        'Anchor AV valve leaflets against systole. Posteromedial muscle usually has single-vessel (PDA) supply and is vulnerable in inferior MI.',
        'Удерживают створки АВ-клапанов в систолу. Заднемедиальная мышца обычно питается одной ветвью (ЗМЖВ) и уязвима при нижнем ИМ.'),
      s('fibrous_skeleton', 'Fibrous skeleton', 'Фиброзный скелет сердца', 'Skeleton fibrosum cordis', null, null, 'anterior', true,
        'Four valve rings insulating atria from ventricles; pierced only by the bundle of His. Accessory pathways crossing it cause WPW.',
        'Четыре фиброзных кольца — изолятор между предсердиями и желудочками; пропускает лишь пучок Гиса. Дополнительные пути дают WPW.'),
    ],
  },
  {
    key: 'vessels',
    name: { en: 'Great vessels', ru: 'Магистральные сосуды' },
    structures: [
      s('aorta', 'Aorta', 'Аорта', 'Aorta', null, null, 'anterior', false,
        'Leaves LV behind the pulmonary trunk; diastolic elastic recoil drives coronary perfusion. Type A dissection can mimic inferior STEMI.',
        'Отходит от ЛЖ позади лёгочного ствола; эластическая отдача в диастолу питает коронары. Расслоение типа A может имитировать нижний STEMI.'),
      s('pulmonary_trunk', 'Pulmonary trunk', 'Лёгочный ствол', 'Truncus pulmonalis', null, null, 'anterior', false,
        'Most anterior great vessel rising from RV infundibulum. PE shows sinus tachycardia, SI QIII TIII, RBBB and V1–V4 T inversion.',
        'Самый передний магистральный сосуд из инфундибулума ПЖ. При ТЭЛА: синусовая тахикардия, SI QIII TIII, БПНПГ и инверсия T в V1–V4.'),
      s('svc', 'Superior vena cava', 'Верхняя полая вена', 'Vena cava superior', 'SVC', 'ВПВ', 'anterior', false,
        'Enters the upper right atrium where the SA node sits. Pacemaker leads enter via SVC.',
        'Впадает в верхнюю часть ПП у СА-узла. Через неё проводят электроды кардиостимулятора.'),
      s('ivc', 'Inferior vena cava', 'Нижняя полая вена', 'Vena cava inferior', 'IVC', 'НПВ', 'right', false,
        'Enters the lower posterior right atrium. The cavotricuspid isthmus between IVC and tricuspid ring sustains typical atrial flutter.',
        'Впадает в нижнезаднюю часть ПП. Кавотрикуспидальный перешеек между НПВ и трикуспидальным кольцом — звено типичного трепетания предсердий.'),
      s('pulmonary_veins', 'Pulmonary veins', 'Лёгочные вены', 'Venae pulmonales', null, null, 'right', false,
        'Four veins returning oxygenated blood to posterior LA. Ectopic triggers in their muscle sleeves initiate most paroxysmal AF.',
        'Четыре вены приносят артериальную кровь в заднюю стенку ЛП. Эктопические очаги в их муфтах запускают большинство пароксизмов ФП.'),
    ],
  },
  {
    key: 'coronary',
    name: { en: 'Coronary circulation', ru: 'Коронарное кровоснабжение' },
    structures: [
      s('left_main', 'Left main coronary artery', 'Ствол левой коронарной артерии', 'A. coronaria sinistra', 'LM', 'СЛКА', 'anterior', false,
        'Short trunk dividing into LAD and LCx. Critical stenosis shows ST elevation in aVR (+ V1) with widespread ST depression.',
        'Короткий ствол, делится на ПМЖВ и ОВ. Критический стеноз даёт подъём ST в aVR (+ V1) с распространённой депрессией ST.'),
      s('lad', 'Left anterior descending', 'Передняя межжелудочковая ветвь', 'R. interventricularis anterior', 'LAD', 'ПМЖВ', 'anterior', false,
        'Runs down the anterior interventricular groove to the apex; supplies anterior LV, anterior 2/3 septum. Occlusion: ST elevation V1–V4.',
        'Идёт по передней межжелудочковой борозде к верхушке; питает переднюю стенку ЛЖ и 2/3 перегородки. Окклюзия: подъём ST в V1–V4.'),
      s('lcx', 'Left circumflex artery', 'Огибающая ветвь', 'R. circumflexus', 'LCx', 'ОВ', 'left', false,
        'Runs in the left AV groove to the lateral/posterior wall. Occlusion: lateral ST elevation (I, aVL, V5–V6) or posterior (V7–V9).',
        'Идёт по левой венечной борозде к боковой/задней стенке. Окклюзия: подъём ST в I, aVL, V5–V6 или задний ИМ (V7–V9).'),
      s('rca', 'Right coronary artery', 'Правая коронарная артерия', 'A. coronaria dextra', 'RCA', 'ПКА', 'right', false,
        'Supplies RV, inferior LV wall and usually SA/AV nodes. Occlusion: inferior STEMI (II, III, aVF; III > II), often bradycardia/AV block.',
        'Питает ПЖ, нижнюю стенку ЛЖ и обычно СА/АВ-узлы. Окклюзия: нижний STEMI (II, III, aVF; III > II), часты брадикардия и АВ-блокады.'),
      s('pda', 'Posterior descending artery', 'Задняя межжелудочковая ветвь', 'R. interventricularis posterior', 'PDA', 'ЗМЖВ', 'inferior', false,
        'Runs in the posterior interventricular groove; supplies the inferior wall and the posterior third of the septum. Comes off the RCA, in left dominance off the LCx. Occlusion: ST elevation II, III, aVF.',
        'Идёт по задней межжелудочковой борозде; питает нижнюю стенку и заднюю треть перегородки. Отходит от ПКА, при левом типе — от ОВ. Окклюзия: подъём ST во II, III, aVF.'),
      s('coronary_dominance', 'Coronary dominance', 'Тип кровоснабжения', null, null, null, 'inferior', false,
        'Named after the artery giving the PDA: ~70% right-dominant (RCA), ~20% co-dominant, ~10% left-dominant (LCx).',
        'Называется по артерии, дающей ЗМЖВ: ~70 % правый (ПКА), ~20 % сбалансированный, ~10 % левый (ОВ).'),
      s('coronary_sinus', 'Coronary sinus', 'Венечный синус', 'Sinus coronarius', 'CS', 'ВС', 'posterior', false,
        'Drains cardiac veins into RA in the posterior AV groove; landmark of the triangle of Koch and route for CRT LV leads.',
        'Собирает вены сердца в ПП по задней венечной борозде; ориентир треугольника Коха и путь для ЛЖ-электрода СРТ.'),
    ],
  },
  {
    key: 'wall',
    name: { en: 'Heart wall', ru: 'Стенка сердца' },
    structures: [
      s('pericardium', 'Pericardium', 'Перикард', 'Pericardium', null, null, 'anterior', false,
        'Fibrous + serous sac around the heart. Acute pericarditis causes diffuse concave ST elevation and PR depression.',
        'Фиброзная и серозная оболочки вокруг сердца. Острый перикардит даёт диффузный вогнутый подъём ST и депрессию PR.'),
      s('epicardium', 'Epicardium', 'Эпикард', 'Epicardium', null, null, 'anterior', false,
        'Outer visceral serous layer carrying coronary vessels. Transmural injury reaching epicardium causes ST elevation.',
        'Наружный висцеральный листок с коронарными сосудами. Трансмуральное повреждение до эпикарда вызывает подъём ST.'),
      s('myocardium', 'Myocardium', 'Миокард', 'Myocardium', null, null, 'anterior', true,
        'Contractile muscle layer (LV 8–12 mm, RV 3–5 mm). Mass shapes QRS voltage; necrosis leaves pathological Q waves.',
        'Сократительный мышечный слой (ЛЖ 8–12 мм, ПЖ 3–5 мм). Масса определяет вольтаж QRS; некроз оставляет патологические зубцы Q.'),
      s('endocardium', 'Endocardium', 'Эндокард', 'Endocardium', null, null, 'anterior', true,
        'Smooth inner lining; houses the Purkinje network. Subendocardial ischaemia manifests as ST depression.',
        'Гладкая внутренняя выстилка; под ней лежит сеть Пуркинье. Субэндокардиальная ишемия проявляется депрессией ST.'),
    ],
  },
  {
    key: 'conduction',
    name: { en: 'Conduction system', ru: 'Проводящая система' },
    structures: [
      s('sa_node', 'Sinoatrial node', 'Синоатриальный узел', 'Nodus sinuatrialis', 'SAN', 'СА-узел', 'right', false,
        'First-order pacemaker (60–100 bpm) at the SVC–RA junction; initiates the P wave.',
        'Водитель ритма I порядка (60–100/мин) у устья ВПВ в ПП; запускает зубец P.'),
      s('internodal_pathways', 'Internodal pathways', 'Межузловые пути', null, null, null, 'anterior', true,
        'Conduct the impulse across both atria (Bachmann’s bundle to LA) in 80–100 ms.',
        'Проводят импульс по обоим предсердиям (пучок Бахмана в ЛП) за 80–100 мс.'),
      s('av_node', 'Atrioventricular node', 'Атриовентрикулярный узел', 'Nodus atrioventricularis', 'AVN', 'АВ-узел', 'anterior', true,
        'In the triangle of Koch; provides physiological PR delay (120–200 ms) so atria fill ventricles.',
        'В треугольнике Коха; обеспечивает физиологическую задержку PR (120–200 мс) для наполнения желудочков.'),
      s('his_bundle', 'Bundle of His', 'Пучок Гиса', 'Fasciculus atrioventricularis', null, null, 'anterior', true,
        'Sole normal electrical bridge through the fibrous skeleton from atria to ventricles.',
        'Единственный в норме электрический мост через фиброзный скелет между предсердиями и желудочками.'),
      s('bundle_branches', 'Bundle branches', 'Ножки пучка Гиса', 'Crus dextrum et sinistrum', null, null, 'anterior', true,
        'Right and left (anterior/posterior fascicles) along the septum; blocks widen QRS ≥ 120 ms (RBBB / LBBB).',
        'Правая и левая (передняя/задняя ветви) вдоль перегородки; блокады расширяют QRS ≥ 120 мс (БПНПГ / БЛНПГ).'),
      s('left_bundle_branch', 'Left bundle branch', 'Левая ножка пучка Гиса', 'Crus sinistrum', 'LBB', 'ЛНПГ', 'anterior', true,
        'Runs under the left side of the septum and divides into an anterior and a posterior fascicle. LBBB: QRS ≥ 120 ms, broad notched R in I, aVL, V5–V6.',
        'Идёт под левой поверхностью перегородки и делится на переднюю и заднюю ветви. БЛНПГ: QRS ≥ 120 мс, широкий зазубренный R в I, aVL, V5–V6.'),
      s('right_bundle_branch', 'Right bundle branch', 'Правая ножка пучка Гиса', 'Crus dextrum', 'RBB', 'ПНПГ', 'anterior', true,
        'A single thin strand along the right side of the septum to the anterior papillary muscle of the RV. RBBB: QRS ≥ 120 ms, rsR′ in V1, wide S in I and V6.',
        'Один тонкий тяж по правой стороне перегородки к передней сосочковой мышце ПЖ. БПНПГ: QRS ≥ 120 мс, rsR′ в V1, широкий S в I и V6.'),
      s('purkinje_fibers', 'Purkinje fibres', 'Волокна Пуркинье', 'Rami subendocardiales', null, null, 'anterior', true,
        'Fastest conducting subendocardial network (2–4 m/s); synchronizes ventricular contraction (QRS).',
        'Самая быстрая субэндокардиальная сеть (2–4 м/с); синхронизирует сокращение желудочков (QRS).'),
    ],
  },
];

export const ANATOMY_BY_KEY = new Map();
export const ANATOMY_GROUP_OF_KEY = new Map();
for (const g of ANATOMY_GROUPS) {
  for (const st of g.structures) {
    ANATOMY_BY_KEY.set(st.key, st);
    ANATOMY_GROUP_OF_KEY.set(st.key, g);
  }
}

/**
 * Parses heart.anatomy.json (tolerant, matching HeartAnatomyAnchors.Parse).
 * Returns a Map<lowercaseKey, { key, position: [x,y,z], skin: 'whole'|'cutaway'|'both' }>.
 */
export function parseAnatomyAnchors(data) {
  const result = new Map();
  let obj = data;
  if (typeof data === 'string') {
    try { obj = JSON.parse(data); } catch { return result; }
  }
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.anchors)) return result;
  for (const entry of obj.anchors) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.key !== 'string' || !entry.key.length) continue;
    if (!Array.isArray(entry.position) || entry.position.length !== 3) continue;
    if (!entry.position.every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
    const rawSkin = typeof entry.skin === 'string' ? entry.skin.toLowerCase() : 'whole';
    const skin = rawSkin === 'both' ? 'both' : rawSkin === 'cutaway' ? 'cutaway' : 'whole';
    const k = entry.key.toLowerCase();
    if (!result.has(k)) {
      result.set(k, { key: entry.key, position: [...entry.position], skin });
    }
  }
  return result;
}

export function isAnatomySkinShown(skin, cutaway) {
  if (skin === 'both') return true;
  if (skin === 'cutaway') return !!cutaway;
  return !cutaway;
}

/**
 * Whether a pin is up in the view that `resolved` (resolveViewState) describes: on the skin it is placed on,
 * and for a part of the conduction system also wherever that system shows through the muscle.
 */
export function isAnatomyPinShown(anchor, resolved) {
  const conduction = ANATOMY_GROUP_OF_KEY.get(anchor.key.toLowerCase())?.key === 'conduction';
  return (conduction && !!resolved?.showConduction) || isAnatomySkinShown(anchor.skin, resolved?.cutaway);
}

// --------------------------------------------------------------------------- conduction & ECG

export const CONDUCTION_STAGES = [
  { key: 'sa',       en: 'SA node',                ru: 'СА-узел',                   arrivalMs: 0,
    phaseEn: 'P wave — atrial depolarization',        phaseRu: 'Зубец P — деполяризация предсердий' },
  { key: 'atria',    en: 'Atrial conduction',      ru: 'Проведение по предсердиям', arrivalMs: 60,
    phaseEn: 'P wave — atrial depolarization',        phaseRu: 'Зубец P — деполяризация предсердий' },
  { key: 'av',       en: 'AV node',                ru: 'АВ-узел',                   arrivalMs: 100,
    phaseEn: 'PR segment — AV nodal delay',           phaseRu: 'Сегмент PR — задержка в АВ-узле' },
  { key: 'his',      en: 'Bundle of His',          ru: 'Пучок Гиса',                arrivalMs: 170,
    phaseEn: 'PR segment — conduction in the bundle of His', phaseRu: 'Сегмент PR — проведение по пучку Гиса' },
  { key: 'bundles',  en: 'Bundle branches',        ru: 'Ножки пучка Гиса',          arrivalMs: 190,
    phaseEn: 'PR segment — bundle branches',          phaseRu: 'Сегмент PR — ножки пучка Гиса' },
  { key: 'purkinje', en: 'Purkinje fibers',        ru: 'Волокна Пуркинье',          arrivalMs: 210,
    phaseEn: 'QRS — Purkinje network',                phaseRu: 'QRS — сеть Пуркинье' },
  { key: 'apex',     en: 'Ventricular myocardium', ru: 'Миокард желудочков',        arrivalMs: 245,
    phaseEn: 'QRS complete — ventricles depolarized', phaseRu: 'QRS завершён — желудочки деполяризованы' },
];

const STAGE_BY_KEY = new Map(CONDUCTION_STAGES.map((st) => [st.key, st]));

/**
 * Normalizes heart.conduction.json entries (handles both PascalCase from Windows sidecar and
 * camelCase from asset-spec-3d-heart.md) sorted by arrivalMs.
 */
export function normalizeConductionNodes(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const n of list) {
    if (!n || typeof n !== 'object') continue;
    const key = String(n.key ?? n.Key ?? '').toLowerCase();
    const anchor = n.anchor ?? n.Anchor;
    const arrivalMs = Number(n.arrivalMs ?? n.ArrivalMs);
    if (!key || !Array.isArray(anchor) || anchor.length < 3 || !Number.isFinite(arrivalMs)) continue;
    const coords = [Number(anchor[0]), Number(anchor[1]), Number(anchor[2])];
    if (!coords.every(Number.isFinite)) continue;
    const tmpl = STAGE_BY_KEY.get(key);
    out.push({
      key,
      labelEn: n.labelEn ?? n.LabelEn ?? tmpl?.en ?? key,
      labelRu: n.labelRu ?? n.LabelRu ?? tmpl?.ru ?? key,
      anchor: coords,
      arrivalMs,
    });
  }
  out.sort((a, b) => a.arrivalMs - b.arrivalMs);
  return out;
}

/** The locators of asset-spec §4.2 are empties named with this prefix and the key of their stage. */
export const CONDUCTION_LOCATOR_PREFIX = 'cond_node_';
/** cond_* meshes the build grew on the walls of the ventricles, as opposed to the artist's network. */
export const CONDUCTION_NET_SUFFIX = '_net';

/**
 * The conduction stages of a model: the places come from its locators ({ key: [x, y, z] }), times and
 * labels from the clinical template, and heart.conduction.json (`raw`) overrides whatever it gives.
 */
export function resolveConductionNodes(locators, raw) {
  const nodes = new Map();
  for (const st of CONDUCTION_STAGES) {
    const anchor = locators?.[st.key];
    if (anchor) nodes.set(st.key, { key: st.key, labelEn: st.en, labelRu: st.ru, anchor: [...anchor], arrivalMs: st.arrivalMs });
  }
  for (const n of normalizeConductionNodes(raw)) nodes.set(n.key, n);
  return [...nodes.values()].sort((a, b) => a.arrivalMs - b.arrivalMs);
}

/**
 * When the impulse reaches each vertex of a cond_* mesh, in ms. `u` is the U of its UV map, which holds
 * the place between the seven stages: 0 at the SA node, 1/6 at `atria` ... 1 at `apex` (asset-spec §8).
 */
export function conductionArrivals(u, nodes = []) {
  const times = CONDUCTION_STAGES.map((st) => nodes.find((n) => n.key === st.key)?.arrivalMs ?? st.arrivalMs);
  const last = times.length - 1;
  return Float32Array.from(u, (value) => {
    const stage = clamp(value, 0, 1) * last;
    const k = Math.min(last - 1, Math.floor(stage));
    return times[k] + (times[k + 1] - times[k]) * (stage - k);
  });
}

export function phaseCaptionForKey(key, lang = 'en') {
  const st = STAGE_BY_KEY.get(String(key ?? '').toLowerCase());
  if (!st) return '';
  return lang === 'ru' ? st.phaseRu : st.phaseEn;
}

/**
 * The stage the impulse is in at tMs: the last one it has reached, so the 100-170 ms between the arrivals
 * at the AV node and at the bundle of His are the AV delay. The ventricular muscle (`apex`) holds until the
 * QRS ends at qrsOffMs; null after that.
 */
export function conductionStageAt(nodes, tMs, qrsOffMs = Infinity) {
  if (!nodes?.length || tMs >= qrsOffMs) return null;
  let key = nodes[0].key;
  for (const n of nodes) if (tMs >= n.arrivalMs) key = n.key;
  return key;
}

/**
 * Samples the depolarization pulse at tMs into the cardiac cycle (matching ConductionPath.Sample).
 * Returns { position: [x,y,z], stageIndex, key } or null during repolarisation/diastole.
 */
export function sampleConduction(nodes, tMs) {
  if (!nodes || nodes.length === 0) return null;
  const totalMs = nodes[nodes.length - 1].arrivalMs;
  if (tMs <= nodes[0].arrivalMs) {
    return { position: [...nodes[0].anchor], stageIndex: 0, key: nodes[0].key };
  }
  if (tMs >= totalMs) return null;
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i], b = nodes[i + 1];
    if (tMs >= a.arrivalMs && tMs < b.arrivalMs) {
      const f = b.arrivalMs > a.arrivalMs ? (tMs - a.arrivalMs) / (b.arrivalMs - a.arrivalMs) : 0;
      return {
        position: [
          a.anchor[0] + (b.anchor[0] - a.anchor[0]) * f,
          a.anchor[1] + (b.anchor[1] - a.anchor[1]) * f,
          a.anchor[2] + (b.anchor[2] - a.anchor[2]) * f,
        ],
        stageIndex: i + 1,
        key: b.key,
      };
    }
  }
  return null;
}

/** Conduction-anchored ECG timing matching Heart3DDialog.BuildEcgTiming. */
export function buildEcgTiming(bpm, nodes = []) {
  const rr = 60000 / clamp(bpm, 20, 300);
  const nodeMs = (key, fallback) => {
    const found = nodes.find((n) => n.key === key);
    return found ? found.arrivalMs : fallback;
  };
  const tSa = nodeMs('sa', 0);
  const tAv = nodeMs('av', 100);
  const tPurkinje = nodeMs('purkinje', 210);
  const tApex = nodeMs('apex', 245);

  const pOn = tSa + 25;
  const pOff = tAv + 35;
  const pMu = (pOn + pOff) / 2;
  const pSigma = Math.max((pOff - pOn) / 5, 4);

  const qrsOn = tPurkinje;
  const qrsOff = tApex + 55;
  const qrsDur = Math.max(qrsOff - qrsOn, 40);
  const k = qrsDur / 90;

  const qt = Math.max(400 * Math.cbrt(rr / 1000), 220);
  const tSigma = clamp(0.16 * (qt - qrsDur), 22, 55);
  const tMu = Math.max(qrsOn + qt - 1.9 * tSigma, qrsOff + 40 + 2 * tSigma);

  return {
    cycleMs: rr,
    pMu, pSigma,
    qMu: qrsOn + 0.13 * qrsDur, qSigma: 8 * k,
    rMu: qrsOn + 0.38 * qrsDur, rSigma: 9.5 * k,
    sMu: qrsOn + 0.68 * qrsDur, sSigma: 11 * k,
    tMu, tSigma,
    qrsOnMs: qrsOn,
    qrsOffMs: qrsOff,
    tEndMs: tMu + 1.9 * tSigma,
  };
}

function ecgBeat(u, k) {
  const g = (mu, sigma) => Math.exp(-((u - mu) * (u - mu)) / (2 * sigma * sigma));
  return 0.15 * g(k.pMu, k.pSigma)
       - 0.07 * g(k.qMu, k.qSigma)
       + 1.00 * g(k.rMu, k.rSigma)
       - 0.22 * g(k.sMu, k.sSigma)
       + 0.26 * g(k.tMu, k.tSigma);
}

/** Periodic ECG amplitude in mV at tMs into the cycle (matching Heart3DDialog.EcgSampleAt). */
export function ecgSampleAt(tMs, timing) {
  let sum = 0;
  for (let n = -2; n <= 2; n++) sum += ecgBeat(tMs - n * timing.cycleMs, timing);
  return sum;
}

// --------------------------------------------------------------------------- heartbeat

/**
 * When the heart contracts in the `beat` clip (asset-spec §4.3), in ms of the clip's own cycle: the atria
 * from `atrialMs`, the ventricles from `ventricularMs`, at rest again from `endMs` until the next cycle's
 * `atrialMs`. The same times as "beat" in source/heart.build.json, which the clip is built from.
 */
export const BEAT_CLIP = { cycleMs: 800, atrialMs: 60, ventricularMs: 245, endMs: 750 };

/**
 * Where in the `beat` clip (0..1 of its length) the heart is at tMs into a cycle of cycleMs. The impulse
 * takes the same time to the ventricles at every heart rate, so both contractions start at the times they
 * have in the clip. How long the ventricles work follows the heart rate as the QT interval of the ECG does
 * (buildEcgTiming), and the rest between two beats takes what is left. In a fast heart that is next to
 * nothing: the ventricles relax until just before the atria contract again, early in the next cycle.
 */
export function beatClipPosition(tMs, cycleMs) {
  const { cycleMs: clipMs, atrialMs, ventricularMs, endMs } = BEAT_CLIP;
  const left = Math.max(cycleMs + atrialMs - ventricularMs, 1); // until the atria contract again
  const work = Math.min((endMs - ventricularMs) * Math.cbrt(cycleMs / clipMs), 0.95 * left);
  const t = tMs < atrialMs ? tMs + cycleMs : tMs;
  let clip = t;
  if (t > ventricularMs + work) {
    clip = endMs + ((t - ventricularMs - work) / (left - work)) * (clipMs + atrialMs - endMs);
  } else if (t > ventricularMs) {
    clip = ventricularMs + ((t - ventricularMs) / work) * (endMs - ventricularMs);
  }
  return (clip % clipMs) / clipMs;
}

/**
 * The shapes of the clip in the order they have in heart.glb. Only the cutaway skin has the two of the valves:
 * the mitral and tricuspid valves shut, the aortic and pulmonary valves open. At rest, at the end of diastole,
 * it is the other way round.
 */
export const BEAT_SHAPES = ['atrial_systole', 'ventricular_systole', 'av_valves', 'semilunar_valves'];
const [VENTRICULAR_SHAPE, AV_VALVES_SHAPE, SEMILUNAR_SHAPE] = [1, 2, 3];

/**
 * Over this many metres beside an infarct the muscle goes from standing still to its full motion. A sharper
 * border would tear the surface: next to each other, healthy muscle moves by up to 10 mm.
 */
export const STILL_BORDER_M = 0.018;

/**
 * Pure: where an infarct holds the muscle still -> (points, flat xyz) => a share per point: 1 in the infarct,
 * falling smoothly to 0 `border` metres outside. `muscle` (flat xyz) are the places whose zone is known, the
 * outer surface and those inside the heart, and `infarcted` flags those in the infarct. A point belongs with the place
 * nearest to it. The share depends on where a point is and on nothing else, so the layers of the heart stay
 * together.
 */
export function infarctReach(muscle, infarcted, border = STILL_BORDER_M) {
  const inside = [];
  for (let i = 0; i < infarcted.length; i++) if (infarcted[i]) inside.push(muscle[i * 3], muscle[i * 3 + 1], muscle[i * 3 + 2]);
  const nearest = nearestPointFinder(muscle), nearestInside = nearestPointFinder(inside);
  return (points) => {
    const held = new Float32Array(points.length / 3);
    for (let i = 0; inside.length && i < held.length; i++) {
      const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
      const at = nearest(x, y, z) * 3;
      if (infarcted[at / 3]) { held[i] = 1; continue; }
      const squared = (a, k) => (x - a[k]) ** 2 + (y - a[k + 1]) ** 2 + (z - a[k + 2]) ** 2;
      const gap = squared(muscle, at);
      const k = nearestInside(x, y, z, Math.sqrt(gap + border * border)) * 3;
      if (k < 0) continue;
      // How far along the wall the infarct is, however far above or below the wall the point lies
      const t = clamp(Math.sqrt(Math.max(squared(inside, k) - gap, 0)) / border, 0, 1);
      held[i] = 1 - t * t * (3 - 2 * t);
    }
    return held;
  };
}

/**
 * Pure: the share of its systole that the ventricular muscle still performs (customer, stage 6, question 5:
 * as the infarct develops, down to nothing). `held` is infarctReach() there and `infarctShown` the infarct's
 * development x TIMI severity, which also darkens the muscle, so the colour and the motion change together.
 * The atria and the filling of the ventricles do not change.
 */
export const beatAmplitude = (held, infarctShown) => 1 - clamp(held, 0, 1) * clamp(infarctShown, 0, 1);

// --------------------------------------------------------------------------- a thicker wall (hypertrophy)

/**
 * Pure: heart.hypertrophy.json (object or JSON text) -> { radius, positions, left, right }: places of the resting
 * heart (flat xyz, metres) and how far a full hypertrophy of the left and of the right ventricle moves the muscle
 * there. Null for a missing or broken file.
 */
export function parseHypertrophy(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return null; }
  }
  if (!data || data.version !== 1 || !Array.isArray(data.places)) return null;
  const places = data.places.filter((p) => Array.isArray(p) && p.length === 9 && p.every(Number.isFinite));
  if (!places.length) return null;
  const pick = (from) => Float32Array.from(places.flatMap((p) => p.slice(from, from + 3)), (v) => v * 1e-5);
  const radius = (Number.isFinite(data.radiusMm) && data.radiusMm > 0 ? data.radiusMm : 7) / 1000;
  return { radius, positions: pick(0), left: pick(3), right: pick(6) };
}

/**
 * Pure: how far the muscle at each of `points` (flat xyz of the heart at rest) moves for a full hypertrophy ->
 * { left, right } (flat xyz). A point takes the shifts of the places within the radius, the nearest far more than
 * the others, and none where there is no place: a function of where the point is and of nothing else, so the layers of
 * the heart and the edges of the cut stay together.
 */
export function wallShift(hypertrophy, points) {
  const { radius, positions, left, right } = hypertrophy;
  const cells = new Map();
  const cell = (v) => Math.floor(v / radius);
  const key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512);
  for (let i = 0; i < positions.length; i += 3) {
    const k = key(cell(positions[i]), cell(positions[i + 1]), cell(positions[i + 2]));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  }
  const out = { left: new Float32Array(points.length), right: new Float32Array(points.length) };
  for (let p = 0; p < points.length; p += 3) {
    const x = points[p], y = points[p + 1], z = points[p + 2];
    const cx = cell(x), cy = cell(y), cz = cell(z);
    let sum = 0;
    const l = [0, 0, 0], r = [0, 0, 0];
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) for (let k = cz - 1; k <= cz + 1; k++) {
      for (const at of cells.get(key(i, j, k)) ?? []) {
        const d = Math.hypot(positions[at] - x, positions[at + 1] - y, positions[at + 2] - z);
        if (d >= radius) continue;
        const w = ((radius - d) / (d + WALL_NEAR_M)) ** 4;
        sum += w;
        for (let c = 0; c < 3; c++) { l[c] += w * left[at + c]; r[c] += w * right[at + c]; }
      }
    }
    if (sum <= 0) continue;
    for (let c = 0; c < 3; c++) { out.left[p + c] = l[c] / sum; out.right[p + c] = r[c] / sum; }
  }
  return out;
}
/** Below this distance (m) one place is as near as another: smooths the wall between the places. */
const WALL_NEAR_M = 0.0008;

// --------------------------------------------------------------------------- wavefront schemes & intensity

const AP_UPSTROKE_MS = 10;
const AP_PLATEAU_MS = 200;
const AP_REPOL_MS = 100;

export const WAVEFRONT_SCHEMES = {
  classic: {
    name: { en: 'Classic (blue→red)', ru: 'Классическая' },
    stops: [[0, [0, 0, 1]], [1, [1, 0, 0]]],
  },
  thermal: {
    name: { en: 'Thermal', ru: 'Тепловая' },
    stops: [
      [0, [0.02, 0.05, 0.30]], [0.35, [0, 0.65, 0.85]],
      [0.65, [0.20, 0.85, 0.25]], [1, [1, 0.95, 0.20]],
    ],
  },
  viridis: {
    name: { en: 'Viridis', ru: 'Viridis' },
    stops: [
      [0, [0.27, 0, 0.33]], [0.35, [0.13, 0.44, 0.55]],
      [0.70, [0.20, 0.71, 0.47]], [1, [0.99, 0.91, 0.14]],
    ],
  },
  ice: {
    name: { en: 'Ice', ru: 'Ледяная' },
    stops: [[0, [0.01, 0.02, 0.12]], [1, [0.55, 0.88, 1]]],
  },
  fire: {
    name: { en: 'Fire', ru: 'Огненная' },
    stops: [[0, [0.08, 0, 0]], [0.5, [1, 0.25, 0]], [1, [1, 1, 0.65]]],
  },
};

export function wavefrontIntensity(tSince) {
  if (!Number.isFinite(tSince) || tSince < 0) return 0;
  if (tSince < AP_UPSTROKE_MS) return tSince / AP_UPSTROKE_MS;
  if (tSince < AP_UPSTROKE_MS + AP_PLATEAU_MS) return 1;
  if (tSince < AP_UPSTROKE_MS + AP_PLATEAU_MS + AP_REPOL_MS) {
    return 1 - (tSince - AP_UPSTROKE_MS - AP_PLATEAU_MS) / AP_REPOL_MS;
  }
  return 0;
}

export function sampleWavefrontScheme(schemeId, t, out = [0, 0, 0]) {
  const stops = (WAVEFRONT_SCHEMES[schemeId] ?? WAVEFRONT_SCHEMES.classic).stops;
  const u = clamp(t, 0, 1);
  for (let i = 1; i < stops.length; i++) {
    if (u <= stops[i][0]) {
      const [p0, c0] = stops[i - 1], [p1, c1] = stops[i];
      const f = p1 - p0 > 1e-6 ? (u - p0) / (p1 - p0) : 0;
      out[0] = c0[0] + (c1[0] - c0[0]) * f;
      out[1] = c0[1] + (c1[1] - c0[1]) * f;
      out[2] = c0[2] + (c1[2] - c0[2]) * f;
      return out;
    }
  }
  const last = stops[stops.length - 1][1];
  out[0] = last[0]; out[1] = last[1]; out[2] = last[2];
  return out;
}

// --------------------------------------------------------------------------- SurfaceMesh & EikonalSolver (JS port)

/**
 * Welded indexed triangle surface (flat Float32Array positions + Int32Array triangles + CSR adjacency),
 * ported from CardioSimulator.Core/Domain/SurfaceMesh.cs.
 */
/** The colour a wave of the Orchestra gives the muscle it runs over (linear RGB). */
export const WAVE_GLOW = ['1.0', '0.55', '0.04'];
/** How fast a wave runs through the muscle itself, against one the Purkinje fibres spread (the Orchestra). */
const MUSCLE_SPEED = 0.7;
/** How much sooner than the Purkinje fibres an accessory pathway lights the ventricles (WPW), ms. */
const PATHWAY_LEAD_MS = 40;
/** An atrium reaches this much further from its pin than a great vessel does, metres (wallAt). */
const ATRIUM_REACH_M = 0.008;

/** The same number for vertices at one place, for a surface whose seams double them (flat xyz) -> Int32Array. */
export function joinedPoints(points, eps = 1e-6) {
  const first = new Map();
  return Int32Array.from({ length: points.length / 3 }, (_, i) => {
    const key = `${Math.round(points[i * 3] / eps)},${Math.round(points[i * 3 + 1] / eps)},${Math.round(points[i * 3 + 2] / eps)}`;
    if (!first.has(key)) first.set(key, i);
    return first.get(key);
  });
}

/** How often the way of a strand is evened out along it when the wall under it grows. */
const STRAND_ROUNDS = 60;

/** Evens out vectors given per vertex (flat xyz, changed in place) over the edges of a surface, `rounds` times. */
export function smoothOver(values, corners, joined, rounds) {
  const edges = new Set();
  const n = values.length / 3;
  for (let t = 0; t + 2 < corners.length; t += 3) {
    const [a, b, c] = [joined[corners[t]], joined[corners[t + 1]], joined[corners[t + 2]]];
    for (const [i, j] of [[a, b], [b, c], [c, a]]) if (i !== j) edges.add(i < j ? i * n + j : j * n + i);
  }
  const from = Int32Array.from(edges, (e) => Math.floor(e / n)), to = Int32Array.from(edges, (e) => e % n);
  const count = new Float32Array(n).fill(1);
  for (let e = 0; e < from.length; e++) { count[from[e]]++; count[to[e]]++; }
  for (let round = 0; round < rounds; round++) {
    const sum = Float32Array.from(values);
    for (let e = 0; e < from.length; e++) {
      const i = from[e] * 3, j = to[e] * 3;
      for (let c = 0; c < 3; c++) { sum[i + c] += values[j + c]; sum[j + c] += values[i + c]; }
    }
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) values[i * 3 + c] = sum[i * 3 + c] / count[i];
  }
  for (let i = 0; i < n; i++) if (joined[i] !== i) for (let c = 0; c < 3; c++) values[i * 3 + c] = values[joined[i] * 3 + c];
}

/** The unit normal of a surface at every joined vertex, from the faces around it (flat xyz, at the joined number). */
export function facingOf(points, corners, joined) {
  const out = new Float32Array(points.length);
  for (let t = 0; t + 2 < corners.length; t += 3) {
    const [a, b, c] = [corners[t] * 3, corners[t + 1] * 3, corners[t + 2] * 3];
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (let k = 0; k < 3; k++) { const j = joined[corners[t + k]] * 3; out[j] += n[0]; out[j + 1] += n[1]; out[j + 2] += n[2]; }
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]);
    if (l > 0) { out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; }
  }
  return out;
}

export class SurfaceMesh {
  constructor(positions, triangles) {
    this.positions = positions;   // Float32Array length 3 * V
    this.triangles = triangles;   // Int32Array length 3 * T
    this.vertexCount = positions.length / 3;
    this.triangleCount = triangles.length / 3;

    const adjStart = new Int32Array(this.vertexCount + 1);
    for (let i = 0; i < triangles.length; i++) adjStart[triangles[i] + 1]++;
    for (let v = 0; v < this.vertexCount; v++) adjStart[v + 1] += adjStart[v];

    const adjTriangles = new Int32Array(triangles.length);
    const cursor = adjStart.slice(0, this.vertexCount);
    for (let t = 0; t < this.triangleCount; t++) {
      const b = t * 3;
      adjTriangles[cursor[triangles[b]]++] = t;
      adjTriangles[cursor[triangles[b + 1]]++] = t;
      adjTriangles[cursor[triangles[b + 2]]++] = t;
    }
    this.adjStart = adjStart;
    this.adjTriangles = adjTriangles;
  }

  /**
   * Welds spatially coincident vertices within weldEpsilon into a connected graph.
   * rawPositions: Float32Array (3 * rawCount), rawIndices: Int32Array/Uint32Array/Array.
   * Returns { mesh: SurfaceMesh, rawToWelded: Int32Array }.
   */
  static weld(rawPositions, rawIndices, weldEpsilon) {
    const rawCount = rawPositions.length / 3;
    const rawToWelded = new Int32Array(rawCount);
    const welded = [];

    if (weldEpsilon > 0) {
      const epsSq = weldEpsilon * weldEpsilon;
      const invEps = 1 / weldEpsilon;
      const grid = new Map();
      for (let i = 0; i < rawCount; i++) {
        const px = rawPositions[i * 3], py = rawPositions[i * 3 + 1], pz = rawPositions[i * 3 + 2];
        const cx = Math.floor(px * invEps), cy = Math.floor(py * invEps), cz = Math.floor(pz * invEps);
        let found = -1;
        outer: for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dz = -1; dz <= 1; dz++) {
              const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
              if (!bucket) continue;
              for (let k = 0; k < bucket.length; k++) {
                const wi = bucket[k];
                const ddx = welded[wi * 3] - px, ddy = welded[wi * 3 + 1] - py, ddz = welded[wi * 3 + 2] - pz;
                if (ddx * ddx + ddy * ddy + ddz * ddz <= epsSq) {
                  found = wi;
                  break outer;
                }
              }
            }
          }
        }
        if (found < 0) {
          found = welded.length / 3;
          welded.push(px, py, pz);
          const key = `${cx},${cy},${cz}`;
          let own = grid.get(key);
          if (!own) { own = []; grid.set(key, own); }
          own.push(found);
        }
        rawToWelded[i] = found;
      }
    } else {
      const exact = new Map();
      for (let i = 0; i < rawCount; i++) {
        const px = rawPositions[i * 3], py = rawPositions[i * 3 + 1], pz = rawPositions[i * 3 + 2];
        const key = `${px},${py},${pz}`;
        let wi = exact.get(key);
        if (wi === undefined) {
          wi = welded.length / 3;
          welded.push(px, py, pz);
          exact.set(key, wi);
        }
        rawToWelded[i] = wi;
      }
    }

    const inputTriCount = Math.floor(rawIndices.length / 3);
    const triTmp = new Int32Array(inputTriCount * 3);
    let triOut = 0;
    for (let t = 0; t < inputTriCount; t++) {
      const r0 = rawIndices[t * 3], r1 = rawIndices[t * 3 + 1], r2 = rawIndices[t * 3 + 2];
      if (r0 < 0 || r0 >= rawCount || r1 < 0 || r1 >= rawCount || r2 < 0 || r2 >= rawCount) continue;
      const a = rawToWelded[r0], b = rawToWelded[r1], c = rawToWelded[r2];
      if (a === b || b === c || a === c) continue;
      triTmp[triOut++] = a;
      triTmp[triOut++] = b;
      triTmp[triOut++] = c;
    }

    return {
      mesh: new SurfaceMesh(Float32Array.from(welded), triTmp.subarray(0, triOut)),
      rawToWelded,
    };
  }

  nearestVertex(pt) {
    if (this.vertexCount === 0) return -1;
    const p = this.positions;
    let best = 0;
    let dx = p[0] - pt[0], dy = p[1] - pt[1], dz = p[2] - pt[2];
    let bestSq = dx * dx + dy * dy + dz * dz;
    for (let i = 1; i < this.vertexCount; i++) {
      dx = p[i * 3] - pt[0]; dy = p[i * 3 + 1] - pt[1]; dz = p[i * 3 + 2] - pt[2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestSq) { bestSq = d; best = i; }
    }
    return best;
  }

  /** Flags (1) every vertex that the triangles join to one of `vertices`, those included. */
  reachableFrom(vertices) {
    const seen = new Uint8Array(this.vertexCount);
    const stack = [];
    const visit = (v) => {
      if (v < 0 || v >= this.vertexCount || seen[v]) return;
      seen[v] = 1;
      stack.push(v);
    };
    for (const v of vertices) visit(v);
    while (stack.length) {
      const u = stack.pop();
      for (let k = this.adjStart[u]; k < this.adjStart[u + 1]; k++) {
        const b = this.adjTriangles[k] * 3;
        visit(this.triangles[b]);
        visit(this.triangles[b + 1]);
        visit(this.triangles[b + 2]);
      }
    }
    return seen;
  }

  computeVertexNormals() {
    const p = this.positions, tris = this.triangles;
    const nrm = new Float32Array(this.vertexCount * 3);
    for (let t = 0; t < this.triangleCount; t++) {
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      const abx = p[b * 3] - p[a * 3], aby = p[b * 3 + 1] - p[a * 3 + 1], abz = p[b * 3 + 2] - p[a * 3 + 2];
      const acx = p[c * 3] - p[a * 3], acy = p[c * 3 + 1] - p[a * 3 + 1], acz = p[c * 3 + 2] - p[a * 3 + 2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      nrm[a * 3] += nx; nrm[a * 3 + 1] += ny; nrm[a * 3 + 2] += nz;
      nrm[b * 3] += nx; nrm[b * 3 + 1] += ny; nrm[b * 3 + 2] += nz;
      nrm[c * 3] += nx; nrm[c * 3 + 1] += ny; nrm[c * 3 + 2] += nz;
    }
    for (let i = 0; i < this.vertexCount; i++) {
      const k = i * 3;
      const len = Math.hypot(nrm[k], nrm[k + 1], nrm[k + 2]);
      if (len > 1e-12) { nrm[k] /= len; nrm[k + 1] /= len; nrm[k + 2] /= len; }
      else { nrm[k] = 0; nrm[k + 1] = 0; nrm[k + 2] = 1; }
    }
    return nrm;
  }

  computeVertexGradient(values) {
    const p = this.positions, tris = this.triangles;
    const grad = new Float32Array(this.vertexCount * 3);
    const weight = new Float32Array(this.vertexCount);
    for (let t = 0; t < this.triangleCount; t++) {
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      const fa = values[a], fb = values[b], fc = values[c];
      if (!Number.isFinite(fa) || !Number.isFinite(fb) || !Number.isFinite(fc)) continue;
      const pax = p[a * 3], pay = p[a * 3 + 1], paz = p[a * 3 + 2];
      const pbx = p[b * 3], pby = p[b * 3 + 1], pbz = p[b * 3 + 2];
      const pcx = p[c * 3], pcy = p[c * 3 + 1], pcz = p[c * 3 + 2];
      const abx = pbx - pax, aby = pby - pay, abz = pbz - paz;
      const acx = pcx - pax, acy = pcy - pay, acz = pcz - paz;
      const fnx = aby * acz - abz * acy;
      const fny = abz * acx - abx * acz;
      const fnz = abx * acy - aby * acx;
      const twoArea = Math.hypot(fnx, fny, fnz);
      if (twoArea < 1e-12) continue;
      const nhx = fnx / twoArea, nhy = fny / twoArea, nhz = fnz / twoArea;
      // edges opposite a (c-b), b (a-c), c (b-a)
      const e0x = pcx - pbx, e0y = pcy - pby, e0z = pcz - pbz;
      const e1x = pax - pcx, e1y = pay - pcy, e1z = paz - pcz;
      const e2x = pbx - pax, e2y = pby - pay, e2z = pbz - paz;
      const gx = (fa * (nhy * e0z - nhz * e0y) + fb * (nhy * e1z - nhz * e1y) + fc * (nhy * e2z - nhz * e2y)) / twoArea;
      const gy = (fa * (nhz * e0x - nhx * e0z) + fb * (nhz * e1x - nhx * e1z) + fc * (nhz * e2x - nhx * e2z)) / twoArea;
      const gz = (fa * (nhx * e0y - nhy * e0x) + fb * (nhx * e1y - nhy * e1x) + fc * (nhx * e2y - nhy * e2x)) / twoArea;
      const area = twoArea * 0.5;
      grad[a * 3] += gx * area; grad[a * 3 + 1] += gy * area; grad[a * 3 + 2] += gz * area; weight[a] += area;
      grad[b * 3] += gx * area; grad[b * 3 + 1] += gy * area; grad[b * 3 + 2] += gz * area; weight[b] += area;
      grad[c * 3] += gx * area; grad[c * 3 + 1] += gy * area; grad[c * 3 + 2] += gz * area; weight[c] += area;
    }
    for (let i = 0; i < this.vertexCount; i++) {
      if (weight[i] > 1e-12) {
        grad[i * 3] /= weight[i];
        grad[i * 3 + 1] /= weight[i];
        grad[i * 3 + 2] /= weight[i];
      }
    }
    return grad;
  }

  solveLaplace(fixedMask, fixedValues, iterations = 200) {
    const n = this.vertexCount;
    const sets = Array.from({ length: n }, () => new Set());
    const tris = this.triangles;
    for (let t = 0; t < this.triangleCount; t++) {
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      sets[a].add(b); sets[a].add(c);
      sets[b].add(a); sets[b].add(c);
      sets[c].add(a); sets[c].add(b);
    }
    const start = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) start[i + 1] = start[i] + sets[i].size;
    const nbr = new Int32Array(start[n]);
    for (let i = 0; i < n; i++) {
      let k = start[i];
      for (const j of sets[i]) nbr[k++] = j;
    }
    const val = new Float32Array(n);
    for (let i = 0; i < n; i++) val[i] = fixedMask[i] ? fixedValues[i] : 0;
    for (let it = 0; it < iterations; it++) {
      for (let i = 0; i < n; i++) {
        if (fixedMask[i]) continue;
        const s0 = start[i], e0 = start[i + 1];
        if (e0 === s0) continue;
        let acc = 0;
        for (let k = s0; k < e0; k++) acc += val[nbr[k]];
        val[i] = acc / (e0 - s0);
      }
    }
    return val;
  }
}

/**
 * Nearest-point search over a flat xyz array, for thousands of queries: the points are sorted along x
 * once and swept outwards from the query. Returns (x, y, z, within) -> point index, -1 when there are none,
 * or none nearer than `within`.
 */
export function nearestPointFinder(points) {
  const n = Math.floor(points.length / 3);
  const order = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => points[a * 3] - points[b * 3]);
  return (x, y, z, within = Infinity) => {
    let lo = 0, hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (points[order[mid] * 3] < x) lo = mid + 1;
      else hi = mid;
    }
    let best = -1, bestSq = within * within;
    for (const step of [1, -1]) {
      for (let i = step > 0 ? lo : lo - 1; i >= 0 && i < n; i += step) {
        const k = order[i] * 3;
        const dx = points[k] - x;
        if (dx * dx >= bestSq) break;
        const dy = points[k + 1] - y, dz = points[k + 2] - z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestSq) { bestSq = d; best = order[i]; }
      }
    }
    return best;
  };
}

class MinHeap {
  constructor() { this.ids = []; this.keys = []; }
  get size() { return this.ids.length; }
  push(id, key) {
    let i = this.ids.length;
    this.ids.push(id);
    this.keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= key) break;
      this.ids[i] = this.ids[p];
      this.keys[i] = this.keys[p];
      i = p;
    }
    this.ids[i] = id;
    this.keys[i] = key;
  }
  pop() {
    const id = this.ids[0];
    const lastId = this.ids.pop();
    const lastKey = this.keys.pop();
    const n = this.ids.length;
    if (n > 0) {
      let i = 0;
      while (true) {
        const l = i * 2 + 1, r = l + 1;
        let sm = i;
        if (l < n && this.keys[l] < (sm === i ? lastKey : this.keys[sm])) sm = l;
        if (r < n && this.keys[r] < (sm === i ? lastKey : this.keys[sm])) sm = r;
        if (sm === i) break;
        this.ids[i] = this.ids[sm];
        this.keys[i] = this.keys[sm];
        i = sm;
      }
      this.ids[i] = lastId;
      this.keys[i] = lastKey;
    }
    return id;
  }
}

function twoPointUpdate(p, target, a, b, tA, tB, slowness) {
  const tx = p[target * 3], ty = p[target * 3 + 1], tz = p[target * 3 + 2];
  const eAx = p[a * 3] - tx, eAy = p[a * 3 + 1] - ty, eAz = p[a * 3 + 2] - tz;
  const eBx = p[b * 3] - tx, eBy = p[b * 3 + 1] - ty, eBz = p[b * 3 + 2] - tz;
  const m11 = eAx * eAx + eAy * eAy + eAz * eAz;
  const m12 = eAx * eBx + eAy * eBy + eAz * eBz;
  const m22 = eBx * eBx + eBy * eBy + eBz * eBz;
  const det = m11 * m22 - m12 * m12;
  if (det <= 1e-18) return Infinity;
  const qa = (m11 + m22 - 2 * m12) / det;
  const qB = (m22 * tA - m12 * tB - m12 * tA + m11 * tB) / det;
  const qC = (tA * (m22 * tA - m12 * tB) + tB * (m11 * tB - m12 * tA)) / det - slowness * slowness;
  const disc = qB * qB - qa * qC;
  if (disc < 0 || qa <= 0) return Infinity;
  const t0 = (qB + Math.sqrt(disc)) / qa;
  if (t0 < tA || t0 < tB) return Infinity;
  const dA = t0 - tA, dB = t0 - tB;
  const lA = (m22 * dA - m12 * dB) / det;
  const lB = (m11 * dB - m12 * dA) / det;
  if (lA < 0 || lB < 0) return Infinity;
  return t0;
}

/**
 * Fast Marching eikonal solver |∇T| = 1/F on a SurfaceMesh (ported from EikonalSolver.cs).
 * seeds: [{ vertexIndex, timeOffsetMs }], options: { defaultSpeed, blocked?: Uint8Array }.
 */
export function solveEikonal(mesh, seeds, { defaultSpeed = 1, blocked = null } = {}) {
  const n = mesh.vertexCount;
  const time = new Float32Array(n).fill(Infinity);
  const state = new Uint8Array(n); // 0 Far, 1 Considered, 2 Accepted
  const band = new MinHeap();
  const p = mesh.positions, tris = mesh.triangles;
  const adjStart = mesh.adjStart, adjTris = mesh.adjTriangles;

  for (const seed of seeds) {
    const v = seed.vertexIndex;
    if (v < 0 || v >= n) continue;
    if (blocked && blocked[v]) continue;
    if (seed.timeOffsetMs < time[v]) {
      time[v] = seed.timeOffsetMs;
      state[v] = 1;
      band.push(v, seed.timeOffsetMs);
    }
  }

  const slowness = 1 / Math.max(defaultSpeed, 1e-9);

  const updateVertex = (target, from, third) => {
    if (state[target] === 2) return;
    if (blocked && blocked[target]) return;
    const dx = p[target * 3] - p[from * 3];
    const dy = p[target * 3 + 1] - p[from * 3 + 1];
    const dz = p[target * 3 + 2] - p[from * 3 + 2];
    let cand = time[from] + Math.hypot(dx, dy, dz) * slowness;
    if (state[third] === 2) {
      const face = twoPointUpdate(p, target, from, third, time[from], time[third], slowness);
      if (face < cand) cand = face;
    }
    if (cand < time[target]) {
      time[target] = cand;
      if (state[target] === 0) state[target] = 1;
      band.push(target, cand);
    }
  };

  while (band.size > 0) {
    const u = band.pop();
    if (state[u] === 2) continue;
    state[u] = 2;
    const s0 = adjStart[u], e0 = adjStart[u + 1];
    for (let k = s0; k < e0; k++) {
      const b = adjTris[k] * 3;
      const a0 = tris[b], a1 = tris[b + 1], a2 = tris[b + 2];
      let v1, v2;
      if (a0 === u) { v1 = a1; v2 = a2; }
      else if (a1 === u) { v1 = a0; v2 = a2; }
      else { v1 = a0; v2 = a1; }
      updateVertex(v1, u, v2);
      updateVertex(v2, u, v1);
    }
  }
  return time;
}

/**
 * Depolarization of the whole muscle. Atria and ventricles are insulated from each other by the fibrous
 * skeleton, so each side has its own seeds and the wave does not cross from one to the other; only the
 * conduction system (whose arrival times are in the ventricular seeds) joins them.
 * ventricular: Uint8Array, 1 for ventricular muscle. Vertices neither side reaches though nothing blocks
 * them (leaflets cut off by the border) follow their neighbours.
 */
export function solveChambers(mesh, { atria, ventricles, ventricular, blocked = null, defaultSpeed = 1 }) {
  const n = mesh.vertexCount;
  const side = (own) => Uint8Array.from({ length: n }, (_, i) => (ventricular[i] !== own || blocked?.[i] ? 1 : 0));
  const time = solveEikonal(mesh, atria, { defaultSpeed, blocked: side(0) });
  const below = solveEikonal(mesh, ventricles, { defaultSpeed, blocked: side(1) });
  for (let i = 0; i < n; i++) if (ventricular[i]) time[i] = below[i];
  const reached = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(time[i])) reached.push({ vertexIndex: i, timeOffsetMs: time[i] });
  const rest = solveEikonal(mesh, reached, { defaultSpeed, blocked });
  for (let i = 0; i < n; i++) if (!Number.isFinite(time[i])) time[i] = rest[i];
  return time;
}

/** Rule-based epicardial fibre directions (ported from Heart3DDialog.ComputeFiberDirections). */
export function computeFiberDirections(mesh, helixAngleDeg = -60) {
  const n = mesh.vertexCount;
  const p = mesh.positions;
  if (n === 0) return new Float32Array(0);
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += p[i * 3]; cy += p[i * 3 + 1]; cz += p[i * 3 + 2]; }
  cx /= n; cy /= n; cz /= n;

  let vx = 0, vy = 0, vz = 0;
  for (let i = 0; i < n; i++) {
    const dx = p[i * 3] - cx, dy = p[i * 3 + 1] - cy, dz = p[i * 3 + 2] - cz;
    vx += dx * dx; vy += dy * dy; vz += dz * dz;
  }
  let ax = vx >= vy && vx >= vz ? 1 : 0;
  let ay = ax === 0 && vy >= vz ? 1 : 0;
  let az = ax === 0 && ay === 0 ? 1 : 0;
  for (let it = 0; it < 30; it++) {
    let rx = 0, ry = 0, rz = 0;
    for (let i = 0; i < n; i++) {
      const dx = p[i * 3] - cx, dy = p[i * 3 + 1] - cy, dz = p[i * 3 + 2] - cz;
      const d = dx * ax + dy * ay + dz * az;
      rx += dx * d; ry += dy * d; rz += dz * d;
    }
    const len = Math.hypot(rx, ry, rz);
    if (len > 1e-9) { ax = rx / len; ay = ry / len; az = rz / len; }
  }

  const proj = new Float32Array(n);
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = (p[i * 3] - cx) * ax + (p[i * 3 + 1] - cy) * ay + (p[i * 3 + 2] - cz) * az;
    proj[i] = v;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  const range = Math.max(mx - mn, 1e-6);
  const lo = mn + 0.08 * range, hi = mx - 0.08 * range;
  const mask = new Uint8Array(n);
  const vals = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (proj[i] <= lo) { mask[i] = 1; vals[i] = 0; }
    else if (proj[i] >= hi) { mask[i] = 1; vals[i] = 1; }
  }
  const phi = mesh.solveLaplace(mask, vals, 180);
  const longAxis = mesh.computeVertexGradient(phi);
  const normals = mesh.computeVertexNormals();
  const theta = (helixAngleDeg * Math.PI) / 180;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const fiber = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = i * 3;
    const nx = normals[k], ny = normals[k + 1], nz = normals[k + 2];
    let lx = longAxis[k], ly = longAxis[k + 1], lz = longAxis[k + 2];
    const dot = lx * nx + ly * ny + lz * nz;
    lx -= nx * dot; ly -= ny * dot; lz -= nz * dot;
    const l = Math.hypot(lx, ly, lz);
    if (l < 1e-6) continue;
    lx /= l; ly /= l; lz /= l;
    const crossX = ny * lz - nz * ly;
    const crossY = nz * lx - nx * lz;
    const crossZ = nx * ly - ny * lx;
    fiber[k] = lx * cos + crossX * sin;
    fiber[k + 1] = ly * cos + crossY * sin;
    fiber[k + 2] = lz * cos + crossZ * sin;
  }
  return fiber;
}

/**
 * Builds streamline line-segment endpoints + per-endpoint activation times. The spacing is worked out
 * from skinVertices, which counts the whole skin where `mesh` is only the part of it the wave runs on.
 */
export function buildStreamlines(mesh, activation, directions, lengthScale, maxSegments = 5000,
  skinVertices = mesh.vertexCount) {
  const normals = mesh.computeVertexNormals();
  const half = Math.max(lengthScale * 0.011, 1e-4);
  const lift = lengthScale * 0.003;
  const n = mesh.vertexCount;
  const stride = Math.max(1, Math.floor(skinVertices / maxSegments));
  const p = mesh.positions;
  const pos = [];
  const acts = [];
  for (let v = 0; v < n; v += stride) {
    const t = activation[v];
    if (!Number.isFinite(t)) continue;
    const k = v * 3;
    let dx = directions[k], dy = directions[k + 1], dz = directions[k + 2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) continue;
    dx /= len; dy /= len; dz /= len;
    const px = p[k] + normals[k] * lift;
    const py = p[k + 1] + normals[k + 1] * lift;
    const pz = p[k + 2] + normals[k + 2] * lift;
    pos.push(px - dx * half, py - dy * half, pz - dz * half, px + dx * half, py + dy * half, pz + dz * half);
    acts.push(t, t);
  }
  return { positions: Float32Array.from(pos), activation: Float32Array.from(acts) };
}

// --------------------------------------------------------------------------- pure state resolver

/**
 * Resolves high-level viewer state against model capabilities into concrete display intent.
 * Pure function (mirroring MatrSim's resolveState) so tests can assert mode & toggle rules.
 */
export function resolveViewState(caps = {}, state = {}) {
  const mode = ['anatomy', 'leads', 'conduction', 'acs'].includes(state.mode) ? state.mode : 'anatomy';
  const cutaway = !!state.cutaway;
  const rawPreset = typeof state.cutPreset === 'string' ? state.cutPreset.toLowerCase() : 'center';
  const cutPreset = CUT_PRESETS[rawPreset] ? rawPreset : 'center';
  const hasAuthoredCutaway = !!caps.hasAuthoredCutaway;
  const hasScaffold = !!caps.hasScaffold;
  const leadsScheme = hasScaffold && !!state.leadsScheme;
  // Beside the twelve leads: the additional chest leads with them, or the Nehb leads in their place
  const nehbLeads = leadsScheme && !!caps.hasNehbLeads && !!state.nehbLeads;
  const extraLeads = leadsScheme && !!caps.hasExtraLeads && !!state.extraLeads && !nehbLeads;
  const xray = !!state.xray;
  const infarct = caps.hasInfarct ? clamp(state.infarct ?? 0, 0, 1) : 0;
  const bpm = clamp(Math.round(state.bpm ?? 75), 40, 180);
  const speed = clamp(state.speed ?? 0.5, 0.01, 1);
  const cutPosition = clamp(state.cutPosition ?? 0.5, 0, 1);
  const wavefront = !!caps.hasConduction && !!state.wavefront;
  const streamlines = !!caps.hasConduction && !!state.streamlines;
  const pathwayGlyph = !!caps.hasConduction && !!state.pathwayGlyph;
  // The heart contracts while the cycle plays; in conduction mode only when asked to (customer, stage 6)
  const beat = !!caps.hasBeatClip && (typeof state.beat === 'boolean' ? state.beat : mode !== 'conduction');
  // The cond_* meshes lie inside the muscle: shown where the view is about them or looks into the heart
  const showConduction = !!caps.hasConductionMeshes && (mode === 'conduction' || cutaway || xray || pathwayGlyph);
  const scheme = WAVEFRONT_SCHEMES[state.wavefrontScheme] ? state.wavefrontScheme : 'classic';
  const orientation = state.streamlineOrientation === 'fiber' ? 'fiber' : 'propagation';
  const useAuthored = hasAuthoredCutaway && CUT_PRESETS[cutPreset].useAuthoredCutaway;
  const showOuterSkin = !(useAuthored && cutaway);
  const showCutawaySkin = useAuthored && cutaway;
  const useRuntimeClip = !useAuthored && cutaway;
  // The branches are part of the whole heart: the cutaway skin has its own arteries painted in.
  const showCoronaries = showOuterSkin;
  const wanted = typeof state.coronary === 'string' ? state.coronary.toUpperCase() : null;
  const coronary = caps.hasCoronaries && showCoronaries && CORONARY_CODES.includes(wanted) ? wanted : null;
  // The artery the infarct comes from (with a territory atlas), and the zones painted on the whole heart
  const asked = typeof state.occluded === 'string' ? state.occluded.toUpperCase() : null;
  const occluded = !caps.hasTerritories ? null : CORONARY_CODES.includes(asked) ? asked : DEFAULT_OCCLUDED;
  const territories = !!caps.hasTerritories && !!state.territories && showOuterSkin;
  // How the muscle is supplied (right or left dominance) and how much flow is left in the occluded artery
  const types = Array.isArray(caps.dominanceTypes) ? caps.dominanceTypes : [];
  const dominance = !caps.hasTerritories ? null : types.includes(state.dominance) ? state.dominance : caps.defaultDominance ?? null;
  const timi = timiGrade(state.timi);
  const severity = caps.hasTerritories ? timiSeverity(timi) : 1;

  return {
    mode,
    cutaway,
    cutPreset,
    showOuterSkin,
    showCutawaySkin,
    showCoronaries,
    coronary,
    occluded,
    dominance,
    timi,
    territories,
    useRuntimeClip,
    cutPosition,
    leadsScheme,
    extraLeads,
    nehbLeads,
    xray,
    infarct,
    severity,
    infarctShown: infarct * severity,
    bpm,
    speed,
    wavefront,
    streamlines,
    pathwayGlyph,
    beat,
    showConduction,
    wavefrontScheme: scheme,
    streamlineOrientation: orientation,
  };
}

// --------------------------------------------------------------------------- Three.js driver

/** A position attribute as a flat xyz array (copies interleaved or normalized attributes). */
function flatPositions(attr) {
  if (!attr.isInterleavedBufferAttribute && !attr.normalized && attr.itemSize === 3) return attr.array;
  const out = new Float32Array(attr.count * 3);
  for (let i = 0; i < attr.count; i++) {
    out[i * 3] = attr.getX(i);
    out[i * 3 + 1] = attr.getY(i);
    out[i * 3 + 2] = attr.getZ(i);
  }
  return out;
}

const SILHOUETTE_ALPHA = 0.20;
const XRAY_ALPHA = 0.5;
const LEADS_FRAME_PADDING = 1.15;
const INFARCT_BLOCK_THRESHOLD = 0.4;
const CONDUCTION_GHOST = 0.42;  // how strongly the conduction system shows through the muscle in front of it
const CONDUCTION_TAIL_MS = 40; // how long a stretch of it glows on after the impulse has passed
const ZONE_TINT = 0.7;         // how strongly the zone colours cover the muscle
const MASK_SOFTEN_PX = 3;      // within the atlas's 4 px bleed past its UV islands
const OCCLUDED_TINT = [0.16, 0.08, 0.12]; // the occluded artery at full infarct (reference R6), linear RGB
const NECROTIC_TINT = [0.148, 0.093, 0.133]; // of dead muscle on the cutaway, linear RGB: as in heart.infarct.jpg
// A picked branch is bright yellow (reference R2), the branches it comes from orange
const CORONARY_HIGHLIGHT = { color: 0xffd60a, emissive: 0x6b5200 };
const CORONARY_PARENT_HIGHLIGHT = { color: 0xff8a1f, emissive: 0x4a2400 };

/**
 * Drives shared/3d/heart.glb (and optional sidecars) with Three.js.
 * Pass THREE in so the host page owns module resolution.
 */
export class HeartModelDriver {
  constructor(THREE, gltf, sidecars = {}) {
    this.THREE = THREE;
    this.gltf = gltf;
    this.root = gltf.scene;
    this.problems = [];

    this.meshesByRole = { outer: [], cutaway: [], silhouette: [], leads: [], coronary: [], conduction: [] };
    this.allMeshes = [];
    this.originalMatState = new Map();
    this.infarctMaterials = [];
    this.infarctMeshes = new Set();
    this.uInfarctProgress = { value: 0 };

    // Optional animation clip ('beat' per asset-spec-3d-heart.md §4.3)
    this.mixer = gltf.animations?.length ? new THREE.AnimationMixer(this.root) : null;
    this.beatClip = gltf.animations?.find((c) => c.name.toLowerCase() === 'beat') ?? gltf.animations?.[0] ?? null;
    this.beatAction = null;
    if (this.mixer && this.beatClip) {
      this.beatAction = this.mixer.clipAction(this.beatClip);
      this.beatAction.play();
      this.beatAction.paused = true;
    }
    this._beatPoints = null;       // finds the vertex of the heart nearest to a point (_bindToBeat)
    this._beatBindings = new Map(); // place at rest -> the vertex it moves with (movedPoint)
    this._clipWeights = null;       // reads the weights of the clip at a moment (beatWeightsAt)
    this.walls = { left: 0, right: 0 }; // how far the walls of the ventricles are thickened (setWalls)
    this.hypertrophy = parseHypertrophy(sidecars.hypertrophy ?? null);
    this._wallShifts = new Map();   // mesh -> where each vertex goes in full hypertrophy
    this.waves = null;              // the waves of the Orchestra, in place of the sinus wave (setWaves)
    this._waveSkins = new Map();    // the welded skins those waves run over
    this._muted = '';               // the parts of the conduction system that carry no impulse (muteConduction)
    this._heldMuscle = null;        // the places whose supply zone is known (_updateHeld)
    this._heldKey = null;           // the occlusion the `held` attributes are worked out for

    // Sidecars
    this.anatomyAnchors = parseAnatomyAnchors(sidecars.anatomy ?? null);
    this.conductionNodes = resolveConductionNodes(this._conductionLocators(), sidecars.conduction ?? null);
    this.hotspots = Array.isArray(sidecars.hotspots) ? sidecars.hotspots : [];
    this.coronaries = parseCoronaries(sidecars.coronaries ?? null);
    this.infarctTex = sidecars.infarctTex ?? null;
    this.maskTex = sidecars.maskTex ?? null;
    this.maskPixels = sidecars.maskPixels ?? null; // { data: Uint8Array, width, height }
    // Supply territories (§6): the atlas gives the mask of whichever artery is occluded; heart.mask is
    // the stand-in when there is no atlas
    this.territoryZones = parseTerritories(sidecars.territories ?? null);
    this.territoryRules = parseTerritoryRules(sidecars.territories ?? null);
    this.interior = parseInterior(sidecars.territories ?? null);
    this.territoryPixels = sidecars.territoryPixels ?? null; // { data: RGBA, width, height }
    this.territoryTex = sidecars.territoryTex ?? null;
    this.standInMask = { texture: this.maskTex, pixels: this.maskPixels };
    this.uInfarctMask = { value: this.maskTex };
    this.uZoneTint = { value: 0 };
    this.zoneMasks = new Map();
    this.occlusion = null;
    this.preOcclusionMaterials = new Map();
    this.loadedSidecars = sidecars.loadedSidecars ?? [];

    // Runtime clipping plane (fallback when model lacks authored cutaway)
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

    // Wavefront state
    this.wavefrontCache = new Map();
    this.activeSolution = null;
    this.preWavefrontMaterials = new Map();
    this.wavefrontMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.55,
      metalness: 0.05,
    });

    // Highlight of a picked coronary branch and of its parents
    const highlight = (c) => new THREE.MeshStandardMaterial({ ...c, roughness: 0.45, metalness: 0.05 });
    this.coronaryHighlights = [highlight(CORONARY_HIGHLIGHT), highlight(CORONARY_PARENT_HIGHLIGHT)];
    this.preHighlightMaterials = new Map();

    // Overlay scene group (conduction pathway, pulse, streamlines)
    this.overlayGroup = new THREE.Group();
    this.overlayGroup.name = 'CardioSim_Overlays';
    this.root.add(this.overlayGroup);

    this.pathwayGroup = new THREE.Group();
    this.pathwayGroup.visible = false;
    this.overlayGroup.add(this.pathwayGroup);

    this.pulseMesh = null;
    this.streamlineLines = null;

    this._classifyAndSetup();
    this._setupSkinShader();
    this._setupOccludedMaterial();
    this._setupConductionMeshes();
    this._setupInfarctMotion();
    this._buildConductionVisuals();

    this.last = null;
    this._solvedKey = null;
  }

  get capabilities() {
    return {
      hasAuthoredCutaway: this.meshesByRole.cutaway.length > 0 && this.meshesByRole.outer.length > 0,
      hasScaffold: this.meshesByRole.silhouette.length > 0 || this.meshesByRole.leads.length > 0,
      hasExtraLeads: this.meshesByRole.leads.some((m) => leadSetOfMesh(m.name) === 'extra'),
      hasNehbLeads: this.meshesByRole.leads.some((m) => leadSetOfMesh(m.name) === 'nehb'),
      hasInfarct: !!(this.infarctTex && this.infarctMaterials.length > 0 && (this.standInMask.texture || this.hasTerritoryData())),
      hasTerritories: this.hasTerritoryData() && !!this.territoryTex,
      dominanceTypes: [...this.territoryRules.dominance.types.keys()],
      defaultDominance: this.territoryRules.dominance.default,
      hasConduction: this.conductionNodes.length >= 2,
      hasConductionMeshes: this.meshesByRole.conduction.length > 0,
      hasAnatomyPins: this.anatomyAnchors.size > 0,
      hasHotspots: this.hotspots.length > 0,
      hasCoronaries: this.meshesByRole.coronary.length > 0,
      hasBeatClip: !!this.beatClip,
      hasHypertrophy: !!this.hypertrophy,
    };
  }

  /** { key: world position } of the cond_node_* locators in the model. */
  _conductionLocators() {
    const out = {};
    this.root.updateMatrixWorld?.(true);
    this.root.traverse?.((o) => {
      if (o.isMesh || !o.name?.startsWith(CONDUCTION_LOCATOR_PREFIX)) return;
      out[o.name.slice(CONDUCTION_LOCATOR_PREFIX.length)] = [12, 13, 14].map((i) => o.matrixWorld.elements[i]);
    });
    return out;
  }

  hasTerritoryData() {
    return this.territoryZones.length > 0 && !!this.territoryPixels;
  }

  /** The surface of the whole heart: the outer skin and the coronary branches lying on it. */
  wholeSkinMeshes() {
    return [...this.meshesByRole.outer, ...this.meshesByRole.coronary];
  }

  /**
   * The surface of the cutaway skin as the artist modelled it. The conduction system was part of it, so it
   * still counts when the view into the opening is measured; the networks grown on its walls do not.
   */
  cutawaySurfaceMeshes() {
    return [...this.meshesByRole.cutaway, ...this.meshesByRole.conduction.filter((m) => !m.name.endsWith(CONDUCTION_NET_SUFFIX))];
  }

  /** The world box of a mesh at rest. Box3.expandByObject() would add how far the heartbeat takes it. */
  _restBox(mesh) {
    return new this.THREE.Box3().setFromBufferAttribute(mesh.geometry.attributes.position).applyMatrix4(mesh.matrixWorld);
  }

  /** { mesh, index } of the vertex of the beating heart nearest to a place at rest, or null. */
  _bindToBeat(x, y, z) {
    if (!this.beatClip) return null;
    if (!this._beatPoints) {
      const points = [], owners = [];
      const v = new this.THREE.Vector3();
      for (const role of ['outer', 'cutaway', 'coronary', 'conduction']) {
        for (const mesh of this.meshesByRole[role]) {
          if (!mesh.geometry.morphAttributes.position?.length || !mesh.morphTargetInfluences) continue;
          const pos = mesh.geometry.attributes.position;
          owners.push({ mesh, first: points.length / 3 });
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
            points.push(v.x, v.y, v.z);
          }
        }
      }
      this._beatPoints = { nearest: points.length ? nearestPointFinder(points) : () => -1, owners };
    }
    const at = this._beatPoints.nearest(x, y, z);
    if (at < 0) return null;
    const owner = this._beatPoints.owners.reduce((best, o) => (o.first <= at ? o : best)); // in order of `first`
    return { mesh: owner.mesh, index: at - owner.first };
  }

  /**
   * Where a place on or in the heart at rest ([x, y, z], such as an anatomy pin) is at this moment of the
   * beat. All layers of the heart move as one, so it moves with the vertex nearest to it.
   */
  movedPoint(position) {
    const key = position.join();
    if (!this._beatBindings.has(key)) this._beatBindings.set(key, this._bindToBeat(...position));
    const bound = this._beatBindings.get(key);
    const out = [...position];
    if (!bound) return out;
    const { mesh, index } = bound;
    const v = this._beatShift(mesh, index, new this.THREE.Vector3());
    const wall = this._wallShifts.get(mesh);
    if (wall) v.set(...[0, 1, 2].map((c) => v.getComponent(c) + this.walls.left * wall.left[index * 3 + c] + this.walls.right * wall.right[index * 3 + c]));
    const e = mesh.matrixWorld.elements;
    for (let r = 0; r < 3; r++) out[r] += e[r] * v.x + e[4 + r] * v.y + e[8 + r] * v.z;
    return out;
  }

  /** Adds to `v` how far the beat has moved a vertex, in the mesh's own frame, as the shader does it. */
  _beatShift(mesh, index, v) {
    this._step ??= new this.THREE.Vector3();
    const held = mesh.geometry.attributes.held;
    mesh.geometry.morphAttributes.position.forEach((target, k) => {
      let weight = mesh.morphTargetInfluences[k];
      if (k === VENTRICULAR_SHAPE && held) weight *= beatAmplitude(held.getX(index), this.uInfarctProgress.value);
      if (weight) v.addScaledVector(this._step.fromBufferAttribute(target, index), weight);
    });
    return v;
  }

  /**
   * Infarcted muscle does not contract: every material that moves with the beat scales the ventricular shape
   * by the `held` of the vertex (beatAmplitude). On a healthy heart the factor is 1.
   */
  _setupInfarctMotion() {
    if (!this.beatClip) return;
    const beating = ['outer', 'cutaway', 'coronary', 'conduction'].flatMap((role) => this.meshesByRole[role])
      .filter((m) => m.geometry.morphAttributes.position?.length && m.morphTargetInfluences);
    const materials = new Set([this.wavefrontMaterial, ...this.coronaryHighlights, this.occludedMaterial].filter(Boolean));
    for (const mesh of beating) {
      for (const m of [mesh, ...mesh.children.filter((c) => c.isMesh)]) {
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if (mat) materials.add(mat);
      }
      // Picking by ray reads the vertices here: the same motion as on the screen
      mesh.getVertexPosition = (index, target) => this._beatShift(mesh, index, target.fromBufferAttribute(mesh.geometry.attributes.position, index));
    }
    const inside = new Set(this.meshesByRole.cutaway.flatMap((m) => m.material));
    for (const mat of materials) this._holdInfarct(mat, inside.has(mat));
    this._beatingMeshes = beating;
  }

  /**
   * `darkens`: also give the infarct its colour. The outer skin has its infarct map for that; the cutaway
   * skin has a UV layout of its own and no map, so there the muscle darkens by the `dead` of its vertices.
   */
  _holdInfarct(material, darkens = false) {
    const compile = material.onBeforeCompile, cacheKey = material.customProgramCacheKey;
    const own = cacheKey.call(material);
    const chunk = (name) => this.THREE.ShaderChunk[name].replace(/\*\s*morphTargetInfluences\[\s*i\s*\]/g, '$& * _beats( i )');
    material.onBeforeCompile = (shader, renderer) => {
      compile?.call(material, shader, renderer);
      shader.uniforms.uHeld = this.uInfarctProgress;
      shader.vertexShader = `attribute float held;
        uniform float uHeld;
        float _beats( const in int shape ) { return shape == ${VENTRICULAR_SHAPE} ? 1.0 - held * uHeld : 1.0; }
        ${shader.vertexShader
    .replace('#include <morphnormal_vertex>', chunk('morphnormal_vertex'))
    .replace('#include <morphtarget_vertex>', chunk('morphtarget_vertex'))}`;
      // The waves of the Orchestra light the muscle (setWaves); without them `lit` is 0 everywhere
      shader.vertexShader = `attribute float lit;\nvarying float vLit;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = lit;')}`;
      shader.fragmentShader = `varying float vLit;\n${shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${WAVE_GLOW.join(', ')}), 0.6 * vLit);
        totalEmissiveRadiance += 0.12 * vLit * vec3(${WAVE_GLOW.join(', ')});`,
      )}`;
      if (!darkens) return;
      shader.vertexShader = `attribute float dead;\nvarying float vDead;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvDead = dead;')}`;
      shader.fragmentShader = `varying float vDead;\nuniform float uHeld;\n${shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float _grey = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          vec3 _dead = mix(vec3(_grey), diffuseColor.rgb, 0.3) * vec3(${NECROTIC_TINT.join(', ')});
          diffuseColor.rgb = mix(diffuseColor.rgb, _dead, vDead * uHeld);
        }`,
      )}`;
    };
    material.customProgramCacheKey = () => `${own}_held${darkens ? '_dark' : ''}`;
    material.needsUpdate = true;
  }

  /** Works out where the infarct of the artery picked holds the muscle, once per occlusion. */
  _updateHeld() {
    const key = this.occlusion?.key ?? 'mask';
    if (key === this._heldKey || !this._beatingMeshes?.length) return;
    this._heldKey = key;
    const { THREE } = this;
    const v = new THREE.Vector3();
    const world = (mesh) => {
      const pos = mesh.geometry.attributes.position;
      const out = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).toArray(out, i * 3);
      return out;
    };
    if (!this._heldMuscle) {
      const points = [], uv = [];
      for (const mesh of this.meshesByRole.outer) {
        const map = mesh.geometry.attributes.uv;
        if (!map || /vein/i.test(mesh.name)) continue;
        for (const c of world(mesh)) points.push(c);
        // On the edge of a UV island a vertex can fall on a pixel of the next one: look a little into its triangle
        const first = uv.length, index = mesh.geometry.index?.array ?? Array.from({ length: map.count }, (_, i) => i);
        for (let i = 0; i < map.count; i++) uv.push([map.getX(i), map.getY(i)]);
        for (let i = 0; i + 2 < index.length; i += 3) {
          const tri = [index[i], index[i + 1], index[i + 2]];
          const middle = [0, 1].map((c) => tri.reduce((sum, v) => sum + (c ? map.getY(v) : map.getX(v)), 0) / 3);
          for (const v of tri) uv[first + v] = [0, 1].map((c) => 0.8 * (c ? map.getY(v) : map.getX(v)) + 0.2 * middle[c]);
        }
      }
      for (const { position } of this.interior) points.push(...position);
      this._heldMuscle = { points: Float32Array.from(points), uv };
    }
    const { points, uv } = this._heldMuscle;
    const zones = new Set(this.occlusion?.zones.map((z) => z.code) ?? []);
    const infarcted = Uint8Array.from([...uv.map(([x, y]) => this.sampleMask(x, y) >= 0.5), ...this.interior.map(({ code }) => zones.has(code))]);
    const reach = infarctReach(points, infarcted);
    for (const mesh of this._beatingMeshes) {
      const shapes = mesh.geometry.morphAttributes?.position ?? [];
      const shift = (shape, i) => (shapes[shape] ? v.fromBufferAttribute(shapes[shape], i).toArray([], 0) : [0, 0, 0]);
      const places = world(mesh);
      if (shapes[AV_VALVES_SHAPE]) {
        // The inlet valves are shut while the ventricles work: where their edges meet, they are held alike
        for (let i = 0; i < places.length; i += 3) shift(AV_VALVES_SHAPE, i / 3).forEach((d, c) => { places[i + c] += d; });
      }
      const held = reach(places);
      mesh.geometry.setAttribute('held', new THREE.BufferAttribute(held, 1));
      if (!this.meshesByRole.cutaway?.includes(mesh)) continue;
      // Dead muscle is dark up to about 2 mm from the border of the infarct; the leaflets are no muscle
      const dead = held.map((share, i) => {
        const t = clamp((share - 0.93) / 0.065, 0, 1);
        const leaflet = Math.hypot(...shift(AV_VALVES_SHAPE, i)) + Math.hypot(...shift(SEMILUNAR_SHAPE, i));
        return t * t * (3 - 2 * t) * (1 - clamp(leaflet / 0.0005, 0, 1));
      });
      mesh.geometry.setAttribute('dead', new THREE.BufferAttribute(dead, 1));
    }
    this._holdStreamlines();
  }

  /** The lines of the wave take the `held` of the vertices they move with. */
  _holdStreamlines() {
    const bound = this.streamlineLines?.userData.bound;
    if (!bound) return;
    const held = new Float32Array(bound.length * 2);
    bound.forEach(({ mesh, index }, i) => held.fill(mesh.geometry.attributes.held?.getX(index) ?? 0, i * 2, i * 2 + 2));
    this.streamlineLines.geometry.setAttribute('held', new this.THREE.BufferAttribute(held, 1));
  }

  /** Gives line segments that lie on the heart (a flat xyz array, two points each) its heartbeat. */
  _moveSegmentsWithBeat(lines, positions) {
    const { THREE } = this;
    const bound = [];
    for (let i = 0; i < positions.length; i += 6) {
      const at = this._bindToBeat(...[0, 1, 2].map((c) => (positions[i + c] + positions[i + 3 + c]) / 2));
      if (!at) return;
      bound.push(at);
    }
    if (!bound.length) return;
    // A layer may have fewer shapes than another (only the cutaway has valves): the fullest one leads
    const shapes = (mesh) => mesh.geometry.morphAttributes.position.length;
    const lead = bound.reduce((best, { mesh }) => (shapes(mesh) > shapes(best) ? mesh : best), bound[0].mesh);
    const targets = lead.geometry.morphAttributes.position.map(() => new Float32Array(positions.length));
    const v = new THREE.Vector3();
    for (let i = 0; i < positions.length; i += 6) {
      const { mesh, index } = bound[i / 6];
      const e = mesh.matrixWorld.elements;
      targets.forEach((target, k) => {
        const shape = mesh.geometry.morphAttributes.position[k];
        if (!shape) return;
        v.fromBufferAttribute(shape, index);
        for (let c = 0; c < 3; c++) target[i + c] = target[i + 3 + c] = e[c] * v.x + e[4 + c] * v.y + e[8 + c] * v.z;
      });
    }
    lines.geometry.morphAttributes.position = targets.map((t) => new THREE.BufferAttribute(t, 3));
    lines.geometry.morphTargetsRelative = true;
    lines.updateMorphTargets();
    lines.morphTargetInfluences = lead.morphTargetInfluences; // the clip drives the mesh's own array
    lines.userData.bound = bound;
    this._holdInfarct(lines.material);
  }

  /** The branch codes the model has, in the order of CORONARY_CODES. */
  coronaryCodes() {
    const present = new Set(this.meshesByRole.coronary.map((m) => coronaryCodeOfMesh(m.name)));
    return CORONARY_CODES.filter((c) => present.has(c));
  }

  _classifyAndSetup() {
    const { THREE } = this;
    this.root.updateMatrixWorld(true);
    this.heartBox = new THREE.Box3();
    this.fullBox = new THREE.Box3();

    const matUsers = new Map();
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const role = classifyMesh(o.name);
      this.meshesByRole[role].push(o);
      this.allMeshes.push({ mesh: o, role });
      const box = this._restBox(o);
      if (leadSetOfMesh(o.name) === 'standard') this.fullBox.union(box); // the others are hidden until asked for

      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        if (!matUsers.has(m)) matUsers.set(m, new Set());
        matUsers.get(m).add(role);
      }

      if (role === 'outer' || role === 'coronary' || role === 'conduction') {
        this.heartBox.union(box);
      }
      if (role === 'silhouette' || role === 'leads' || role === 'cutaway') {
        o.visible = false;
      }
    });

    if (this.heartBox.isEmpty()) this.heartBox.copy(this.fullBox);

    // The branches get materials of their own (same textures), so the X-ray view can fade the skin
    // around them while they stay solid and read through it (asset-spec §4.1).
    const branchMaterials = new Map();
    const own = (m) => {
      if (!branchMaterials.has(m)) branchMaterials.set(m, m.clone());
      return branchMaterials.get(m);
    };
    for (const mesh of this.meshesByRole.coronary) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
    }
    this.branchMaterials = new Set(branchMaterials.values());

    this.heartCentroid = this.heartBox.getCenter(new THREE.Vector3());
    const heartSize = this.heartBox.getSize(new THREE.Vector3());
    this.heartMaxDim = Math.max(heartSize.x, heartSize.y, heartSize.z) || 0.12;

    this.sceneCentroid = this.fullBox.getCenter(new THREE.Vector3());
    const sceneSize = this.fullBox.getSize(new THREE.Vector3());
    this.sceneMaxDim = Math.max(sceneSize.x, sceneSize.y, sceneSize.z) || this.heartMaxDim;

    // Camera direction into the authored cutaway's opening (Heart3DDialog.ComputeCutawayViewDirection).
    // An offset under 1% of the heart's size means the two skins don't differ by a removed wall.
    const surfaceParts = (meshes) => meshes.map((mesh) => ({
      positions: flatPositions(mesh.geometry.attributes.position),
      indices: mesh.geometry.index?.array ?? null,
      matrix: mesh.matrixWorld.elements,
    }));
    this.cutawayViewDir = this.meshesByRole.cutaway.length && this.meshesByRole.outer.length
      ? computeCutawayViewDirection(
        surfaceParts(this.wholeSkinMeshes()),
        surfaceParts(this.cutawaySurfaceMeshes()),
        0.01 * this.heartMaxDim,
      )
      : null;

    // Torso framing for ECG leads scheme (matching Heart3DDialog.ComputeLeadsFraming)
    this._computeLeadsFraming();

    // Make the body silhouette (scaffold_*) permanently translucent (matching MakeSilhouetteTranslucent)
    for (const mesh of this.meshesByRole.silhouette) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        const roles = matUsers.get(m);
        if (roles && roles.size > 1) continue;
        m.transparent = true;
        m.opacity = SILHOUETTE_ALPHA;
        m.depthWrite = false;
        m.side = THREE.FrontSide;
        if ('roughness' in m && m.roughness < 0.4) m.roughness = 0.65;
        m.needsUpdate = true;
      }
      mesh.renderOrder = 2;
    }

    // Polish non-textured lead/text materials so roughness=0 doesn't glint darkly without an envmap
    this.untexturedLeadMaterials = [];
    for (const mesh of this.meshesByRole.leads) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        if ('roughness' in m && !m.roughnessMap && m.roughness < 0.25) m.roughness = 0.45;
        if (!m.map && m.color && !this.untexturedLeadMaterials.includes(m)) {
          this.untexturedLeadMaterials.push(m);
        }
        m.needsUpdate = true;
      }
    }

    // Snapshot original material properties for heart meshes (the conduction system has materials of its
    // own that neither X-ray nor a section touches: _setupConductionMeshes)
    for (const role of ['outer', 'cutaway', 'coronary']) {
      for (const mesh of this.meshesByRole[role]) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m || this.originalMatState.has(m)) continue;
          this.originalMatState.set(m, {
            transparent: m.transparent,
            opacity: m.opacity,
            depthWrite: m.depthWrite,
            side: m.side,
          });
        }
      }
    }
  }

  _computeLeadsFraming() {
    const { THREE } = this;
    if (this.meshesByRole.leads.length === 0) {
      this.leadsCentroid = this.sceneCentroid.clone();
      this.leadsMaxDim = this.sceneMaxDim;
      return;
    }
    const box = new THREE.Box3();
    const standard = this.meshesByRole.leads.filter((m) => leadSetOfMesh(m.name) === 'standard');
    for (const m of [...standard, ...this.wholeSkinMeshes()]) box.union(this._restBox(m));
    const sz = box.getSize(new THREE.Vector3());
    let maxDim = LEADS_FRAME_PADDING * Math.max(sz.x, sz.y, sz.z);
    let centroid = box.getCenter(new THREE.Vector3());
    const cap = 6 * this.heartMaxDim;
    if (maxDim > cap) {
      centroid = this.heartCentroid.clone();
      maxDim = cap;
    }
    this.leadsCentroid = centroid;
    this.leadsMaxDim = maxDim;
  }

  /** Adds the zone tint and the infarct blend to the shading of the whole heart. */
  _setupSkinShader() {
    const infarct = !!this.infarctTex && (!!this.standInMask.texture || this.hasTerritoryData());
    const zones = !!this.territoryTex;
    if (!infarct && !zones) return;
    const seen = new Set();
    for (const mesh of this.wholeSkinMeshes()) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat || !mat.map) continue;
        if (infarct) this.infarctMeshes.add(mesh);
        if (seen.has(mat)) continue;
        seen.add(mat);
        if (infarct) this.infarctMaterials.push(mat);

        for (const tex of [this.infarctTex, this.standInMask.texture, this.territoryTex]) {
          if (!tex) continue;
          tex.flipY = mat.map.flipY;
          tex.needsUpdate = true;
        }
        // The branches keep their own look: the zones are painted on the muscle around them
        const tint = zones && !this.branchMaterials.has(mat);
        const uniforms = {
          ...(infarct ? { uInfarct: { value: this.infarctTex }, uMask: this.uInfarctMask, uProgress: this.uInfarctProgress } : {}),
          ...(tint ? { uZones: { value: this.territoryTex }, uZoneTint: this.uZoneTint } : {}),
        };
        const code = [
          tint && `{
            vec3 _zone = texture2D(uZones, vMapUv).rgb;
            float _inZone = step(0.01, max(_zone.r, max(_zone.g, _zone.b)));
            diffuseColor.rgb = mix(diffuseColor.rgb, _zone, _inZone * uZoneTint);
          }`,
          infarct && `{
            float _infW = texture2D(uMask, vMapUv).r * uProgress;
            diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uInfarct, vMapUv).rgb, _infW);
          }`,
        ].filter(Boolean);
        if (!code.length) continue;
        const declarations = Object.keys(uniforms)
          .map((name) => `uniform ${name === 'uProgress' || name === 'uZoneTint' ? 'float' : 'sampler2D'} ${name};\n`)
          .join('');

        mat.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, uniforms);
          shader.fragmentShader = declarations + shader.fragmentShader.replace(
            '#include <map_fragment>',
            `#include <map_fragment>\n${code.join('\n')}`,
          );
        };
        mat.customProgramCacheKey = () => `cardiosim_skin_v2_${infarct ? 'i' : ''}${tint ? 'z' : ''}`;
        mat.needsUpdate = true;
      }
    }
  }

  /** The look of an occluded artery: the branches' own material, darkened as the infarct develops. */
  _setupOccludedMaterial() {
    this.occludedMaterial = null;
    const [first] = this.branchMaterials;
    if (!this.hasTerritoryData() || !first) return;
    this.occludedMaterial = first.clone();
    this.branchMaterials.add(this.occludedMaterial);
    this.originalMatState.set(this.occludedMaterial, { ...this.originalMatState.get(first) });
  }

  /** Points the infarct (shading and conduction block) at the territory of the occluded artery. */
  _selectOcclusion(code, dominance = null) {
    const effect = code ? occlusionEffect(this.territoryZones, this.coronaries, code, this.territoryRules, dominance) : null;
    this.occlusion = effect;
    let mask = this.standInMask;
    if (effect && this.hasTerritoryData()) {
      mask = this.zoneMasks.get(effect.key);
      if (!mask) {
        const { THREE } = this;
        const { width, height } = this.territoryPixels;
        const data = softenMask(
          buildZoneMask(this.territoryPixels, effect.zones.map((z) => z.colour)), width, height, MASK_SOFTEN_PX,
        );
        const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat);
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.magFilter = THREE.LinearFilter;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.generateMipmaps = true;
        texture.needsUpdate = true;
        mask = { texture, pixels: { data, width, height } };
        this.zoneMasks.set(effect.key, mask);
      }
    }
    this.uInfarctMask.value = mask.texture;
    this.maskPixels = mask.pixels;
  }

  /**
   * Infarct development 0..1, for the host's own animation: shading, the occluded artery and the motion of
   * the infarcted muscle follow.
   * `severity` (0..1, timiSeverity) is the share of it the flow left in the artery lets develop; left out,
   * it is that of the state applied last.
   */
  setInfarctProgress(progress, severity = this.last?.severity ?? 1) {
    const p = clamp(progress, 0, 1);
    const shown = p * clamp(severity, 0, 1);
    this.uInfarctProgress.value = shown;
    if (shown > 0 && this._beatingMeshes) this._updateHeld();
    if (this.last) {
      this.last.infarct = p;
      this.last.infarctShown = shown; // the scar in the wave follows too (ensureWavefront)
    }
    this.occludedMaterial?.color.setRGB(...OCCLUDED_TINT.map((c) => 1 + (c - 1) * shown));
  }

  _restoreOcclusionMaterials() {
    for (const [mesh, material] of this.preOcclusionMaterials.entries()) mesh.material = material;
    this.preOcclusionMaterials.clear();
  }

  /** Darkens the occluded artery and the branches coming off it. */
  _applyOcclusion() {
    if (!this.occlusion || !this.occludedMaterial) return;
    for (const mesh of this.meshesByRole.coronary) {
      if (!coronaryLineage(this.occlusion.vessels, coronaryCodeOfMesh(mesh.name)).includes(this.occlusion.vessel)) continue;
      this.preOcclusionMaterials.set(mesh, mesh.material);
      mesh.material = this.occludedMaterial;
    }
  }

  /**
   * The cond_* meshes: bright at rest; while the cycle plays, dim with a glow that runs through them with
   * the impulse. Each has a faint copy drawn over everything, so what lies inside the muscle shows through.
   */
  _setupConductionMeshes() {
    const { THREE } = this;
    this.conductionUniforms = { uTime: { value: 0 }, uCycle: { value: 800 }, uPlaying: { value: 0 } };
    const glow = (material, ghost) => {
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, this.conductionUniforms);
        shader.vertexShader = `attribute float arrival;\nvarying float vArrival;\n${shader.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\nvArrival = arrival;')}`;
        shader.fragmentShader = `uniform float uTime, uCycle, uPlaying;\nvarying float vArrival;\n${shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float _since = uTime - vArrival;
          _since += uCycle * step(_since, -0.001);
          float _front = vArrival < 0.0 ? 0.0 : exp(-_since / ${CONDUCTION_TAIL_MS.toFixed(1)});
          ${ghost
    ? `diffuseColor.a *= mix(1.0, 0.6 + 1.8 * _front, uPlaying);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.97, 0.8), _front * uPlaying);`
    : 'diffuseColor.rgb *= mix(1.0, 0.45, uPlaying);'}`,
        )}`;
        if (!ghost) {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(1.0, 0.94, 0.7) * _front, uPlaying);`,
          );
        }
      };
      material.customProgramCacheKey = () => `cardiosim_conduction_${ghost ? 'ghost' : 'solid'}`;
      return material;
    };
    const made = new Map();
    for (const mesh of this.meshesByRole.conduction) {
      const source = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!made.has(source)) {
        made.set(source, {
          solid: glow(source.clone(), false),
          ghost: glow(new THREE.MeshBasicMaterial({
            color: source.color, transparent: true, opacity: CONDUCTION_GHOST, depthTest: false, depthWrite: false,
          }), true),
        });
      }
      const { solid, ghost } = made.get(source);
      const uv = mesh.geometry.attributes.uv;
      const count = mesh.geometry.attributes.position.count;
      const times = uv
        ? conductionArrivals(Array.from({ length: count }, (_, i) => uv.getX(i)), this.conductionNodes)
        : new Float32Array(count).fill(-1);
      mesh.geometry.setAttribute('arrival', new THREE.BufferAttribute(times, 1));
      mesh.material = solid;
      mesh.visible = false;
      const through = new THREE.Mesh(mesh.geometry, ghost);
      through.name = `${mesh.name}_through`;
      through.renderOrder = 3;
      through.raycast = () => {};
      if (mesh.morphTargetInfluences) through.morphTargetInfluences = mesh.morphTargetInfluences; // moves with it
      mesh.add(through);
    }
  }

  /**
   * Where the impulse enters the ventricular muscle: the points of the Purkinje fibres with their arrival
   * times, as [{ position, ms }]. Empty for a model without them.
   */
  _purkinjeEntries(side = null) {
    const out = [];
    const v = new this.THREE.Vector3();
    for (const mesh of this.meshesByRole?.conduction ?? []) {
      const arrival = mesh.geometry.attributes.arrival;
      if (!arrival || !/purkinje/i.test(mesh.name) || (side && !side.test(mesh.name))) continue;
      const times = mesh.userData?.arrival; // as they are when the part is not muted
      const pos = mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        out.push({ position: [v.x, v.y, v.z], ms: times ? times[i] : arrival.getX(i) });
      }
    }
    return out;
  }

  /**
   * 1 for ventricular muscle, per point of a flat xyz array; null without a territory atlas. The zones
   * cover exactly the ventricles of the outer skin (asset-spec §6), and a point anywhere in the wall
   * belongs with the outer surface nearest to it.
   */
  _ventricularMask(positions) {
    if (!this.hasTerritoryData()) return null;
    const { data, width, height, channels = 4 } = this.territoryPixels;
    const points = [], zone = [];
    const v = new this.THREE.Vector3();
    for (const mesh of this.meshesByRole.outer) {
      const pos = mesh.geometry.attributes.position, uv = mesh.geometry.attributes.uv;
      if (!uv || /vein/i.test(mesh.name)) continue;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        const x = Math.min(width - 1, Math.floor((uv.getX(i) - Math.floor(uv.getX(i))) * width));
        const y = Math.min(height - 1, Math.floor((uv.getY(i) - Math.floor(uv.getY(i))) * height));
        const k = (y * width + x) * channels;
        points.push(v.x, v.y, v.z);
        zone.push(data[k] | data[k + 1] | data[k + 2] ? 1 : 0);
      }
    }
    if (!points.length) return null;
    const nearest = nearestPointFinder(points);
    return Uint8Array.from({ length: positions.length / 3 }, (_, i) => zone[nearest(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])]);
  }

  _buildConductionVisuals() {
    const { THREE } = this;
    const nodes = this.conductionNodes;
    if (nodes.length < 2) return;

    const nodeRadius = Math.max(this.heartMaxDim * 0.02, 0.0012);
    const tubeRadius = Math.max(this.heartMaxDim * 0.0075, 0.0005);
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xf2bf26,
      emissive: 0x73540d,
      emissiveIntensity: 0.85,
      roughness: 0.35,
      metalness: 0.25,
    });

    const pts = nodes.map((n) => new THREE.Vector3(...n.anchor));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.25);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, tubeRadius, 10, false), goldMat);
    tube.renderOrder = 3;
    this.pathwayGroup.add(tube);

    const sphereGeo = new THREE.SphereGeometry(nodeRadius, 14, 14);
    for (const n of nodes) {
      const sp = new THREE.Mesh(sphereGeo, goldMat);
      sp.position.set(...n.anchor);
      sp.name = `CondNode_${n.key}`;
      sp.renderOrder = 3;
      this.pathwayGroup.add(sp);
    }

    const pulseRadius = Math.max(this.heartMaxDim * 0.032, 0.002);
    const pulseMat = new THREE.MeshStandardMaterial({
      color: 0xfff259,
      emissive: 0xffe033,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    this.pulseMesh = new THREE.Mesh(new THREE.SphereGeometry(pulseRadius, 16, 16), pulseMat);
    this.pulseMesh.visible = false;
    this.pulseMesh.renderOrder = 4;
    this.overlayGroup.add(this.pulseMesh);
  }

  /** Samples the loaded grayscale infarct mask at glTF UV (u, v) in [0, 1]. */
  sampleMask(u, v) {
    const mp = this.maskPixels;
    if (!mp || mp.width <= 0 || mp.height <= 0) return 0;
    const uu = u - Math.floor(u);
    const vv = v - Math.floor(v);
    const x = Math.min(mp.width - 1, Math.floor(uu * mp.width));
    const y = Math.min(mp.height - 1, Math.floor(vv * mp.height));
    return mp.data[y * mp.width + x] / 255;
  }

  /** Lazily solves (and caches) the eikonal wavefront + streamlines for the currently visible skin. */
  ensureWavefront(resolved) {
    if (!this.capabilities.hasConduction) return null;
    if (!resolved.wavefront && !resolved.streamlines) return null;

    const infarctBucket = this.maskPixels ? Math.round(resolved.infarctShown * 10) : 0;
    const scar = infarctBucket ? this.occlusion?.key ?? 'mask' : '';
    const key = `${resolved.showCutawaySkin ? 'cut' : 'whole'}|inf${infarctBucket}${scar}|${resolved.streamlineOrientation}|${this.walls.left},${this.walls.right}`;
    if (this._solvedKey === key && this.activeSolution) return this.activeSolution;

    const targetMeshes = resolved.showCutawaySkin ? this.meshesByRole.cutaway : this.wholeSkinMeshes();
    if (targetMeshes.length === 0) return null;

    let cached = this.wavefrontCache.get(key);
    if (!cached) {
      cached = this._solveWavefrontFor(targetMeshes, infarctBucket / 10, resolved.streamlineOrientation);
      if (this.wavefrontCache.size >= 8) {
        const oldest = this.wavefrontCache.keys().next().value;
        this.wavefrontCache.delete(oldest);
      }
      this.wavefrontCache.set(key, cached);
    }

    this.activeSolution = cached;
    this._solvedKey = key;
    this._installStreamlineGeometry(cached, resolved.wavefrontScheme);
    return cached;
  }

  /**
   * Activation times per mesh. The coronary arteries and veins are tubes lying on the muscle, which the
   * wave must neither miss nor run along: it is solved on the other meshes alone, and every vessel vertex
   * then takes the time of the muscle under it, so one over scar stays dark with it.
   */
  /** The skin of `meshes` as one surface: { surf, rawToWelded, snapshots, vessels }; the vessels lie on it, apart. */
  _weldSkins(meshes) {
    const { THREE } = this;
    const snapshots = [];
    const vessels = [];
    let totalVerts = 0;
    let totalIndices = 0;
    const v3 = new THREE.Vector3();

    this.root.updateMatrixWorld(true);
    for (const mesh of meshes) {
      const geo = mesh.geometry;
      const posAttr = geo.attributes.position;
      if (!posAttr) continue;
      const count = posAttr.count;
      const world = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        v3.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
        world[i * 3] = v3.x; world[i * 3 + 1] = v3.y; world[i * 3 + 2] = v3.z;
      }
      if (classifyMesh(mesh.name) === 'coronary' || /vein/i.test(mesh.name)) {
        vessels.push({ mesh, world });
        continue;
      }
      const idxAttr = geo.index;
      let indices;
      if (idxAttr) {
        indices = idxAttr.array;
      } else {
        const usable = count - (count % 3);
        indices = new Int32Array(usable);
        for (let i = 0; i < usable; i++) indices[i] = i;
      }
      const uvAttr = this.infarctMeshes.has(mesh) ? geo.attributes.uv : null;
      snapshots.push({ mesh, world, indices, uvAttr, base: totalVerts });
      totalVerts += count;
      totalIndices += indices.length;
    }

    const allPos = new Float32Array(totalVerts * 3);
    const allIdx = new Int32Array(totalIndices);
    let idxCursor = 0;
    for (const snap of snapshots) {
      allPos.set(snap.world, snap.base * 3);
      for (let i = 0; i < snap.indices.length; i++) allIdx[idxCursor++] = snap.indices[i] + snap.base;
    }

    const weldEps = Math.max(this.heartMaxDim * 1e-4, 1e-6);
    const { mesh: surf, rawToWelded } = SurfaceMesh.weld(allPos, allIdx, weldEps);
    return { surf, rawToWelded, snapshots, vessels };
  }

  _solveWavefrontFor(meshes, infarctProgress, orientation) {
    const { surf, rawToWelded, snapshots, vessels } = this._weldSkins(meshes);
    const defaultSpeed = Math.max(this.heartMaxDim / 100, 1e-4);

    let blocked = null;
    if (infarctProgress > 0 && this.maskPixels) {
      const blk = new Uint8Array(surf.vertexCount);
      let anyBlocked = false;
      for (const snap of snapshots) {
        if (!snap.uvAttr) continue;
        for (let i = 0; i < snap.uvAttr.count; i++) {
          const mv = this.sampleMask(snap.uvAttr.getX(i), snap.uvAttr.getY(i));
          if (mv * infarctProgress >= INFARCT_BLOCK_THRESHOLD) {
            blk[rawToWelded[snap.base + i]] = 1;
            anyBlocked = true;
          }
        }
      }
      if (anyBlocked) blocked = blk;
    }

    const nearest = nearestPointFinder(surf.positions);
    const seedsAt = (entries) => {
      const first = new Map(); // vertex -> earliest arrival there
      for (const { position: [x, y, z], ms } of entries) {
        const v = nearest(x, y, z);
        if (v < 0) continue;
        const gap = Math.hypot(x - surf.positions[v * 3], y - surf.positions[v * 3 + 1], z - surf.positions[v * 3 + 2]);
        const at = ms + gap / defaultSpeed;
        if (!(first.get(v) <= at)) first.set(v, at);
      }
      return [...first].map(([vertexIndex, timeOffsetMs]) => ({ vertexIndex, timeOffsetMs }));
    };
    const fromNodes = (keep) => seedsAt(this.conductionNodes.filter(keep).map((n) => ({ position: n.anchor, ms: n.arrivalMs })));

    // With the modelled conduction system the atria light from the SA node, and the ventricles only
    // through the Purkinje fibres. A model without it has its seven nodes as seeds on one surface.
    const purkinje = this._purkinjeEntries();
    const ventricular = purkinje.length ? this._ventricularMask(surf.positions) : null;
    let seeds, weldedTimes;
    if (ventricular) {
      const atria = fromNodes((n) => n.key === 'sa');
      const ventricles = seedsAt(purkinje).filter((sd) => ventricular[sd.vertexIndex]);
      seeds = [...atria, ...ventricles];
      weldedTimes = solveChambers(surf, { atria, ventricles, ventricular, blocked, defaultSpeed });
    } else {
      seeds = fromNodes(() => true);
      weldedTimes = solveEikonal(surf, seeds, { defaultSpeed, blocked });
    }
    const meshTimes = new Map();
    for (const snap of snapshots) {
      const count = snap.world.length / 3;
      const times = new Float32Array(count);
      for (let i = 0; i < count; i++) times[i] = weldedTimes[rawToWelded[snap.base + i]];
      meshTimes.set(snap.mesh, times);
    }

    if (vessels.length) {
      // "Under" means muscle the wave reaches on a healthy heart, not the scraps of skin that no seed is
      // joined to.
      const reachable = surf.reachableFrom(seeds.map((s) => s.vertexIndex));
      const points = [];
      const pointTimes = [];
      for (const snap of snapshots) {
        for (let i = 0; i < snap.world.length / 3; i++) {
          const w = rawToWelded[snap.base + i];
          if (!reachable[w]) continue;
          points.push(snap.world[i * 3], snap.world[i * 3 + 1], snap.world[i * 3 + 2]);
          pointTimes.push(weldedTimes[w]);
        }
      }
      const under = nearestPointFinder(points);
      for (const { mesh, world } of vessels) {
        const times = new Float32Array(world.length / 3);
        for (let i = 0; i < times.length; i++) {
          const k = under(world[i * 3], world[i * 3 + 1], world[i * 3 + 2]);
          times[i] = k < 0 ? Infinity : pointTimes[k];
        }
        meshTimes.set(mesh, times);
      }
    }

    const directions = orientation === 'fiber'
      ? computeFiberDirections(surf)
      : surf.computeVertexGradient(weldedTimes);
    const skinVertices = vessels.reduce((sum, v) => sum + v.world.length / 3, surf.vertexCount);
    const streamlines = buildStreamlines(surf, weldedTimes, directions, this.heartMaxDim, undefined, skinVertices);
    return { meshTimes, streamlines, weldedVertices: surf.vertexCount };
  }

  _installStreamlineGeometry(solution, schemeId) {
    const { THREE } = this;
    if (this.streamlineLines) {
      this.overlayGroup.remove(this.streamlineLines);
      this.streamlineLines.geometry.dispose();
      this.streamlineLines = null;
    }
    const { positions, activation } = solution.streamlines;
    if (positions.length === 0) return;
    const colors = new Float32Array(positions.length);
    const rest = sampleWavefrontScheme(schemeId, 0);
    for (let i = 0; i < activation.length; i++) {
      colors[i * 3] = rest[0]; colors[i * 3 + 1] = rest[1]; colors[i * 3 + 2] = rest[2];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      clippingPlanes: this.last?.useRuntimeClip ? [this.clipPlane] : [],
    });
    this.streamlineLines = new THREE.LineSegments(geo, mat);
    this._moveSegmentsWithBeat(this.streamlineLines, positions);
    this._holdStreamlines();
    this.streamlineLines.renderOrder = 3;
    this.overlayGroup.add(this.streamlineLines);
  }

  _restoreWavefrontMaterials() {
    for (const [mesh, origMat] of this.preWavefrontMaterials.entries()) {
      mesh.material = origMat;
      if (mesh.geometry.attributes.color) mesh.geometry.deleteAttribute('color');
    }
    this.preWavefrontMaterials.clear();
  }

  _applyWavefrontMaterials(solution) {
    const { THREE } = this;
    for (const [mesh, times] of solution.meshTimes.entries()) {
      if (!this.preWavefrontMaterials.has(mesh)) {
        this.preWavefrontMaterials.set(mesh, mesh.material);
      }
      mesh.material = this.wavefrontMaterial;
      if (!mesh.geometry.attributes.color || mesh.geometry.attributes.color.count !== times.length) {
        mesh.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(times.length * 3), 3));
      }
    }
  }

  _restoreHighlightMaterials() {
    for (const [mesh, material] of this.preHighlightMaterials.entries()) mesh.material = material;
    this.preHighlightMaterials.clear();
  }

  _applyHighlight(code) {
    if (!code) return;
    const lineage = coronaryLineage(this.coronaries, code);
    for (const mesh of this.meshesByRole.coronary) {
      const rank = lineage.indexOf(coronaryCodeOfMesh(mesh.name));
      if (rank < 0) continue;
      this.preHighlightMaterials.set(mesh, mesh.material);
      mesh.material = this.coronaryHighlights[rank === 0 ? 0 : 1];
    }
  }

  /**
   * The code of the branch under the ray, or null. Only the nearest visible surface counts, unless
   * `throughSkin` (the X-ray view), where a branch behind the translucent skin can be picked too.
   */
  pickCoronary(raycaster, throughSkin = false) {
    if (!this.last?.showCoronaries) return null;
    const targets = throughSkin ? this.meshesByRole.coronary : this.visibleHeartMeshes();
    for (const hit of raycaster.intersectObjects(targets, false)) {
      if (this.last.useRuntimeClip && this.clipPlane.distanceToPoint(hit.point) < 0) continue; // cut away
      return coronaryCodeOfMesh(hit.object.name);
    }
    return null;
  }

  /** Direction from the heart towards a camera that faces the branch. */
  coronaryViewDirection(code) {
    const { THREE } = this;
    const box = new THREE.Box3();
    for (const m of this.meshesByRole.coronary) if (coronaryCodeOfMesh(m.name) === code) box.union(this._restBox(m));
    if (box.isEmpty()) return [...VIEW_DIRECTIONS.anterior];
    const d = box.getCenter(new THREE.Vector3()).sub(this.heartCentroid);
    // A branch near the middle of the heart (the left main) has no side of its own: look from above left.
    if (d.length() < 0.2 * this.heartMaxDim) return [0.55, 0.65, 0.52];
    return d.normalize().toArray();
  }

  /**
   * Camera direction for a cut preset. A preset that shows the authored cutaway skin looks into its
   * opening (cutawayViewDir); every other preset, or a model without a usable cutaway, uses the
   * preset's own viewDir.
   */
  cutViewDirection(presetId = 'center') {
    const preset = CUT_PRESETS[presetId] ?? CUT_PRESETS.center;
    if (preset.useAuthoredCutaway && this.capabilities.hasAuthoredCutaway && this.cutawayViewDir) {
      return [...this.cutawayViewDir];
    }
    return [...preset.viewDir];
  }

  /** Returns the anatomically calibrated default slider position (0..1) for a cut preset. */
  defaultCutPosition(presetId = 'center') {
    const mn = this.heartBox.min, mx = this.heartBox.max;
    const spec = computeCutPlaneSpec(presetId, [mn.x, mn.y, mn.z], [mx.x, mx.y, mx.z], this.conductionNodes, null);
    return spec.defaultCutPosition;
  }

  /** Updates runtime clipping plane for the active anatomical cut preset. */
  updateRuntimeCutPlane(camera, cutPosition) {
    if (!this.last?.useRuntimeClip) return;
    const { THREE } = this;
    const mn = this.heartBox.min, mx = this.heartBox.max;
    const spec = computeCutPlaneSpec(
      this.last.cutPreset,
      [mn.x, mn.y, mn.z],
      [mx.x, mx.y, mx.z],
      this.conductionNodes,
      cutPosition,
    );
    this.clipPlane.set(new THREE.Vector3(...spec.normal), spec.constant);
  }

  /** Applies resolved viewer state to the Three.js scene. */
  apply(state, camera = null) {
    const { THREE } = this;
    const prev = this.last;
    const r = resolveViewState(this.capabilities, state);
    this.last = r;

    // 1. Skins & scaffold visibility
    for (const m of this.meshesByRole.outer) m.visible = r.showOuterSkin;
    for (const m of this.meshesByRole.cutaway) m.visible = r.showCutawaySkin;
    for (const m of this.meshesByRole.coronary) m.visible = r.showCoronaries;
    for (const m of this.meshesByRole.conduction) m.visible = r.showConduction;
    for (const m of this.meshesByRole.silhouette) m.visible = r.leadsScheme;
    for (const m of this.meshesByRole.leads) {
      const set = leadSetOfMesh(m.name);
      const shown = { extra: r.extraLeads, nehb: r.nehbLeads, standard: !r.nehbLeads || /electrode|system/i.test(m.name) }[set];
      m.visible = r.leadsScheme && shown; // the Nehb leads keep only the rings of the twelve
    }

    // 2. Infarct: whose territory, how far, and the zone colours. The highlight and the occlusion come off
    // the branches first, so the wavefront below saves and restores their real materials.
    this._restoreHighlightMaterials();
    this._restoreOcclusionMaterials();
    this._selectOcclusion(r.occluded, r.dominance);
    this.setInfarctProgress(r.infarct, r.severity);
    this.uZoneTint.value = r.territories ? ZONE_TINT : 0;

    // 3. Wavefront material swap / restore (must run before X-ray so wavefront material gets alpha too)
    const skinSwapped = prev && prev.showCutawaySkin !== r.showCutawaySkin;
    if (!r.wavefront || skinSwapped) {
      this._restoreWavefrontMaterials();
    }
    const sol = this.ensureWavefront(r);
    if (r.wavefront && sol) {
      this._applyWavefrontMaterials(sol);
    }
    if (!r.wavefront) this._applyOcclusion();
    this._applyHighlight(r.coronary);

    // 4. Streamlines & static conduction pathway glyph
    this.pathwayGroup.visible = r.pathwayGlyph && !r.showConduction; // a model with cond_* shows those
    if (this.streamlineLines) {
      this.streamlineLines.visible = r.streamlines && !!sol;
    }

    // 5. X-ray translucency & runtime clipping planes on heart meshes
    const planes = r.useRuntimeClip ? [this.clipPlane] : [];
    const applyMatFlags = (mat, orig, fades = true) => {
      mat.clippingPlanes = planes;
      if (r.xray && fades) {
        mat.transparent = true;
        mat.opacity = XRAY_ALPHA;
        mat.depthWrite = false;
      } else if (orig) {
        mat.transparent = orig.transparent;
        mat.opacity = orig.opacity;
        mat.depthWrite = orig.depthWrite;
      } else {
        mat.transparent = false;
        mat.opacity = 1;
        mat.depthWrite = true;
      }
      mat.side = r.useRuntimeClip ? THREE.DoubleSide : (orig ? orig.side : THREE.FrontSide);
      mat.needsUpdate = true;
    };

    for (const [mat, orig] of this.originalMatState.entries()) applyMatFlags(mat, orig, !this.branchMaterials.has(mat));
    for (const mat of this.coronaryHighlights) applyMatFlags(mat, null, false);
    applyMatFlags(this.wavefrontMaterial, null);
    if (this.streamlineLines?.material) {
      this.streamlineLines.material.clippingPlanes = planes;
      this.streamlineLines.material.needsUpdate = true;
    }

    if (r.useRuntimeClip) this.updateRuntimeCutPlane(camera, r.cutPosition);

    return r;
  }

  // ---- the Orchestra (plan 2026-12-3d-window-ecg-and-orchestra §8)

  /** The weights of the shapes (BEAT_SHAPES) of the `beat` clip at `u`, 0..1 of it. */
  beatWeightsAt(u) {
    if (!this.beatClip) return [0, 0, 0, 0];
    if (!this._clipWeights) {
      const track = this.beatClip.tracks.filter((t) => /morphTargetInfluences$/.test(t.name)).sort((a, b) => b.getValueSize() - a.getValueSize())[0];
      if (!track) return [0, 0, 0, 0];
      this._clipWeights = track.createInterpolant(new Float32Array(track.getValueSize()));
    }
    return Array.from(this._clipWeights.evaluate(u * this.beatClip.duration));
  }

  /**
   * Gives the heart these weights of the shapes (heartWeights() of the ECG engine) until the next updateConduction(),
   * so the atria and the ventricles can each keep a time of their own. The beat that is switched off stays off.
   */
  poseHeart(weights) {
    if (!this.beatClip || !this.last?.beat) return;
    for (const mesh of this._beatingMeshes ?? []) {
      for (let k = 0; k < mesh.morphTargetInfluences.length; k++) mesh.morphTargetInfluences[k] = weights[k] ?? 0;
    }
  }

  /**
   * How much thicker than normal the walls of the ventricles are, each 0..1 (heart.hypertrophy.json). The muscle grows
   * inwards; every layer goes with it. -> whether anything changed.
   */
  setWalls(left = 0, right = 0) {
    if (!this.hypertrophy || (left === this.walls.left && right === this.walls.right)) return false;
    while (!this.prepareWalls());
    this.walls = { left, right };
    const v = new this.THREE.Vector3();
    for (const [mesh, wall] of this._wallShifts) {
      if (!wall) continue;
      const { position, normal } = mesh.geometry.attributes;
      const at = Float32Array.from(wall.rest, (x, i) => x + left * wall.left[i] + right * wall.right[i]);
      for (let i = 0; i < position.count; i++) position.setXYZ(i, at[i * 3], at[i * 3 + 1], at[i * 3 + 2]);
      position.needsUpdate = true;
      if (!wall.restNormals) continue;
      // The normals turn as the surface does; its sharp edges stay sharp
      const faces = facingOf(at, wall.corners, wall.joined);
      for (let i = 0; i < normal.count; i++) {
        const j = wall.joined[i] * 3, k = i * 3;
        v.set(wall.restNormals[k] + faces[j] - wall.faces[j], wall.restNormals[k + 1] + faces[j + 1] - wall.faces[j + 1], wall.restNormals[k + 2] + faces[j + 2] - wall.faces[j + 2]);
        if (v.lengthSq() > 1e-8) v.normalize(); else v.fromArray(wall.restNormals, k);
        normal.setXYZ(i, v.x, v.y, v.z);
      }
      normal.needsUpdate = true;
    }
    return true;
  }

  /**
   * Works out where the walls of one more mesh go (setWalls), so that a page can do it bit by bit before a case asks for
   * them: about a second for the whole heart. -> whether all are done.
   */
  prepareWalls() {
    if (!this.hypertrophy) return true;
    const mesh = (this._beatingMeshes ?? []).find((m) => !this._wallShifts.has(m));
    if (!mesh) return true;
    const { position, normal } = mesh.geometry.attributes;
    const shift = this._worldWallShift(mesh);
    if (![shift.left, shift.right].some((list) => list.some((x) => Math.abs(x) > 1e-6))) {
      this._wallShifts.set(mesh, null); // an atrial strand, a vein far from the ventricles
      return false;
    }
    const v = new this.THREE.Vector3();
    // World metres into the frame of the mesh
    const back = new this.THREE.Matrix3().setFromMatrix4(mesh.matrixWorld).invert();
    for (const side of [shift.left, shift.right]) for (let i = 0; i < position.count; i++) v.fromArray(side, i * 3).applyMatrix3(back).toArray(side, i * 3);
    const flat = (attribute) => {
      const out = new Float32Array(attribute.count * 3);
      for (let i = 0; i < attribute.count; i++) v.fromBufferAttribute(attribute, i).toArray(out, i * 3);
      return out;
    };
    const rest = flat(position);
    const corners = mesh.geometry.index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i);
    const joined = joinedPoints(rest);
    this._wallShifts.set(mesh, { ...shift, rest, corners, joined, restNormals: normal ? flat(normal) : null, faces: normal ? facingOf(rest, corners, joined) : null });
    return false;
  }

  /**
   * wallShift() of a mesh, world metres. A strand of the conduction system goes as a whole with the wall it lies on: with
   * the vertex of the cut heart nearest to it. Its far side would lag behind in the depth of the muscle.
   */
  _worldWallShift(mesh) {
    const world = (m) => {
      const { position } = m.geometry.attributes;
      const out = new Float32Array(position.count * 3);
      const v = new this.THREE.Vector3();
      for (let i = 0; i < position.count; i++) v.fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld).toArray(out, i * 3);
      return out;
    };
    const inside = this.meshesByRole.cutaway;
    if (inside.length === 1 && mesh === inside[0] && this._insideShift) return { left: this._insideShift.left.slice(), right: this._insideShift.right.slice() };
    if (!inside.length || !(this.meshesByRole.conduction.includes(mesh) || mesh === inside[0])) return wallShift(this.hypertrophy, world(mesh));
    if (!this._insideShift) { // nothing has moved yet: setWalls() waits until all meshes are prepared
      const points = Float32Array.from(inside.flatMap((m) => [...world(m)]));
      this._insideShift = { nearest: nearestPointFinder(points), ...wallShift(this.hypertrophy, points) };
      if (mesh === inside[0]) return this._worldWallShift(mesh);
    }
    const points = world(mesh), { nearest, left, right } = this._insideShift;
    const out = { left: new Float32Array(points.length), right: new Float32Array(points.length) };
    for (let i = 0; i < points.length; i += 3) {
      const k = nearest(points[i], points[i + 1], points[i + 2]) * 3;
      for (let c = 0; c < 3; c++) { out.left[i + c] = left[k + c]; out.right[i + c] = right[k + c]; }
    }
    // Between the two sides of the septum the nearest wall changes at once; along a strand it must not
    const corners = mesh.geometry.index?.array ?? Uint32Array.from({ length: points.length / 3 }, (_, i) => i);
    const joined = joinedPoints(points);
    smoothOver(out.left, corners, joined, STRAND_ROUNDS);
    smoothOver(out.right, corners, joined, STRAND_ROUNDS);
    return out;
  }

  /** The parts of the conduction system that carry no impulse now stay dark: a RegExp for their names, or null. */
  muteConduction(names = null) {
    const key = names ? String(names) : '';
    if (key === this._muted) return;
    this._muted = key;
    for (const mesh of this.meshesByRole.conduction) {
      const arrival = mesh.geometry.attributes.arrival;
      if (!arrival) continue;
      mesh.userData.arrival ??= Float32Array.from(arrival.array);
      if (names?.test(mesh.name)) arrival.array.fill(-1); else arrival.array.set(mesh.userData.arrival);
      arrival.needsUpdate = true;
    }
  }

  /**
   * The waves that run over the heart in place of that of the sinus beat, or null for that one again:
   *   { atria, ventricles: lists of waveSource() of the ECG engine, quiver: { atria, ventricles }, tMs, light(kind, tMs,
   *     arrivalMs, x, y, z): how lit walls that quiver are }
   * They are painted by updateConduction() as a glow on the muscle, which keeps its own colours where no wave is.
   */
  setWaves(waves) {
    if (!waves && this.waves) {
      for (const { lightOf } of this._waveSkins.values()) for (const mesh of lightOf.keys()) mesh.geometry.deleteAttribute('lit');
    }
    this.waves = waves;
  }

  /** The skin that is up, welded, with the chamber of every vertex and the vertex each one drawn takes its light from. */
  _waveSkin(cut) {
    const name = cut ? 'cut' : 'whole';
    if (!this._waveSkins.has(name)) {
      const { surf, snapshots, vessels, rawToWelded } = this._weldSkins(cut ? this.meshesByRole.cutaway : this.wholeSkinMeshes());
      const lightOf = new Map();
      for (const snap of snapshots) lightOf.set(snap.mesh, Int32Array.from({ length: snap.world.length / 3 }, (_, i) => rawToWelded[snap.base + i]));
      const nearest = nearestPointFinder(surf.positions);
      for (const { mesh, world } of vessels) {
        lightOf.set(mesh, Int32Array.from({ length: world.length / 3 }, (_, i) => nearest(world[i * 3], world[i * 3 + 1], world[i * 3 + 2])));
      }
      // 1: a ventricle, 0: an atrium, 2: a great vessel, which no wave runs over
      const ventricular = this._ventricularMask(surf.positions) ?? new Uint8Array(surf.vertexCount);
      const p = surf.positions;
      for (let i = 0; i < ventricular.length; i++) if (!ventricular[i] && this.wallAt([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]).atrium === false) ventricular[i] = 2;
      this._waveSkins.set(name, { surf, nearest, lightOf, ventricular, times: new Map() });
    }
    return this._waveSkins.get(name);
  }

  /** When a wave from `source` (waveSource()) reaches each vertex of one chamber of a skin, ms; Infinity elsewhere. */
  _waveTimes(skin, source, chamber) {
    const place = source.place ?? this.placeOf(source.key === 'av' ? 'av' : source.origin);
    const key = `${chamber}|${source.key}|${['here', 'av'].includes(source.key) ? place?.map((v) => v.toFixed(3)) : ''}`;
    if (skin.times.has(key)) return skin.times.get(key);
    const own = chamber === 'ventricles' ? 1 : 0;
    const speed = Math.max(this.heartMaxDim / 100, 1e-4);
    const { surf, ventricular } = skin;
    // A wave from one place starts on muscle the normal wave runs over, not on a scrap of the skin nothing is joined to
    const reached = source.key === 'here' || source.key === 'av'
      ? this._waveTimes(skin, { key: own ? 'purkinje' : 'sa', place: null, origin: 'sinus' }, chamber) : null;
    const inChamber = [];
    for (let i = 0; i < surf.vertexCount; i++) if (ventricular[i] === own && (!reached || Number.isFinite(reached[i]))) inChamber.push(i);
    const find = nearestPointFinder(inChamber.flatMap((i) => [surf.positions[i * 3], surf.positions[i * 3 + 1], surf.positions[i * 3 + 2]]));
    const seeds = (list) => list.filter((e) => e.position).map((e) => ({ vertexIndex: inChamber[find(...e.position)], timeOffsetMs: e.ms }));
    const sa = this.conductionNodes.find((n) => n.key === 'sa');
    let from = [], slow = 1;
    if (!inChamber.length) from = [];
    else if (source.key === 'sa') from = seeds([{ position: sa?.anchor, ms: sa?.arrivalMs ?? 0 }]);
    else if (source.key === 'here' || source.key === 'av') { from = seeds([{ position: place, ms: 0 }]); slow = own ? MUSCLE_SPEED : 1; }
    else {
      const side = { left: /left/i, right: /right/i }[source.key];
      const onset = this.conductionNodes.find((n) => n.key === 'purkinje')?.arrivalMs ?? 210;
      from = seeds(this._purkinjeEntries(side));
      if (side) slow = MUSCLE_SPEED;
      if (source.key === 'accessory') {
        from = from.map((s) => ({ ...s, timeOffsetMs: s.timeOffsetMs + PATHWAY_LEAD_MS }));
        from.push(...seeds([{ position: this.placeOf('accessory'), ms: onset }]));
      }
    }
    const blocked = Uint8Array.from(ventricular, (v) => (v === own ? 0 : 1));
    const times = from.length ? solveEikonal(surf, from, { defaultSpeed: speed * slow, blocked }) : new Float32Array(surf.vertexCount).fill(Infinity);
    if (skin.times.size >= 24) skin.times.delete(skin.times.keys().next().value);
    skin.times.set(key, times);
    return times;
  }

  /** Where a beat born at `origin` starts when no tap says where ([x, y, z]), or null. */
  placeOf(origin) {
    const node = { sinus: 'sa', junctional: 'av', av: 'av' }[origin];
    if (node) return this.conductionNodes.find((n) => n.key === node)?.anchor ?? null;
    const pin = { atrial: 'right_atrium', ventricle_left: 'left_ventricle', ventricle_right: 'right_ventricle', accessory: 'lcx',
      bundle_left: 'left_bundle_branch', bundle_right: 'right_bundle_branch' }[origin];
    return this.anatomyAnchors.get(pin)?.position ?? null;
  }

  /** Paints the waves of setWaves() on the skin that is up. */
  _paintWaves(r) {
    const skin = this._waveSkin(r.showCutawaySkin);
    const { surf, ventricular, lightOf } = skin;
    const { waves } = this;
    const light = skin.light ??= new Float32Array(surf.vertexCount);
    light.fill(0);
    for (const chamber of ['atria', 'ventricles']) {
      const own = chamber === 'ventricles' ? 1 : 0;
      const kind = waves.quiver?.[chamber];
      if (kind) {
        const times = this._waveTimes(skin, { key: own ? 'purkinje' : 'sa', place: null, origin: 'sinus' }, chamber);
        const p = surf.positions;
        for (let i = 0; i < light.length; i++) if (ventricular[i] === own) light[i] = waves.light(kind, waves.tMs, times[i], p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
        continue;
      }
      for (const source of waves[chamber] ?? []) {
        const times = this._waveTimes(skin, source, chamber);
        for (let i = 0; i < light.length; i++) if (ventricular[i] === own) light[i] = Math.max(light[i], wavefrontIntensity(source.ms - times[i]));
      }
    }
    for (const [mesh, of] of lightOf) {
      if (!mesh.geometry.attributes.lit) mesh.geometry.setAttribute('lit', new this.THREE.BufferAttribute(new Float32Array(of.length), 1));
      const { lit } = mesh.geometry.attributes;
      for (let i = 0; i < of.length; i++) lit.array[i] = of[i] < 0 ? 0 : light[of[i]];
      lit.needsUpdate = true;
    }
  }

  /**
   * What is under the pointer, for regionOfTap() of the ECG engine, with `point`, its place on the heart at rest:
   * { artery } | { mesh } | { zone } | { atrium }, or null beside the heart.
   */
  tapAt(raycaster, throughSkin = false) {
    const targets = [...this.visibleHeartMeshes()];
    const hits = raycaster.intersectObjects(targets, false).filter((h) => !(this.last?.useRuntimeClip && this.clipPlane.distanceToPoint(h.point) < 0));
    if (!hits.length) return null;
    const hit = (throughSkin && hits.find((h) => this.meshesByRole.conduction.includes(h.object))) || hits[0];
    const position = hit.object.geometry.attributes.position;
    const point = new this.THREE.Vector3().fromBufferAttribute(position, hit.face?.a ?? 0).applyMatrix4(hit.object.matrixWorld).toArray();
    if (this.meshesByRole.coronary.includes(hit.object)) return { artery: coronaryCodeOfMesh(hit.object.name), point };
    if (this.meshesByRole.conduction.includes(hit.object)) return { mesh: hit.object.name, point };
    return { ...this.wallAt(point), point };
  }

  /** The wall at a place of the heart at rest: { zone: code } on a ventricle, { atrium: true | false (a great vessel) }. */
  wallAt(point) {
    this._walls ??= this._zonePlaces();
    const at = this._walls.nearest(...point);
    const zone = at < 0 ? null : this._walls.codes[at];
    if (zone) return { zone };
    const gap = (key) => {
      const p = this.anatomyAnchors.get(key)?.position;
      return p ? Math.hypot(p[0] - point[0], p[1] - point[1], p[2] - point[2]) : Infinity;
    };
    const atria = Math.min(gap('right_atrium'), gap('left_atrium')) - ATRIUM_REACH_M;
    return { atrium: atria <= Math.min(...['aorta', 'pulmonary_trunk', 'svc', 'ivc', 'pulmonary_veins'].map(gap)) };
  }

  /** The supply zone (code, or null on an atrium or a vessel) of the places whose zone is known: the outer skin and the inside. */
  _zonePlaces() {
    const points = [], codes = [];
    const { data, width, height, channels = 4 } = this.territoryPixels ?? {};
    const byColour = new Map(this.territoryZones.map((z) => [z.colour.join(), z.code]));
    const v = new this.THREE.Vector3();
    for (const mesh of data ? this.meshesByRole.outer : []) {
      const { position, uv } = mesh.geometry.attributes;
      if (!uv || /vein/i.test(mesh.name)) continue;
      for (let i = 0; i < position.count; i++) {
        const x = Math.min(width - 1, Math.floor((uv.getX(i) - Math.floor(uv.getX(i))) * width));
        const y = Math.min(height - 1, Math.floor((uv.getY(i) - Math.floor(uv.getY(i))) * height));
        const k = (y * width + x) * channels;
        const lit = data[k] | data[k + 1] | data[k + 2];
        points.push(...v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray());
        codes.push(lit ? byColour.get([data[k], data[k + 1], data[k + 2]].join()) ?? 'ANTERIOR' : null);
      }
    }
    for (const { code, position } of this.interior) { points.push(...position); codes.push(/^none$/i.test(code) ? null : code); }
    return { nearest: points.length ? nearestPointFinder(points) : () => -1, codes };
  }

  /**
   * Advances dynamic conduction visuals (pulse sphere, wavefront vertex colors, streamline colors,
   * and optional glTF 'beat' clip) for cycle time tMs (0..cycleMs). Paused, the heart keeps the shape it
   * has at tMs; at 0 (reset) it is at rest.
   */
  updateConduction(tMs, cycleMs, playing, lang = 'en') {
    const r = this.last;
    if (!r) return { phaseText: '' };

    // Optional glTF 'beat' clip, its contractions in step with the impulse
    if (this.beatAction && this.beatClip) {
      const beating = r.beat && (playing || tMs > 0);
      this.beatAction.time = beating ? beatClipPosition(tMs, cycleMs) * this.beatClip.duration : 0;
      this.mixer.update(0);
    }

    this.conductionUniforms.uTime.value = tMs;
    this.conductionUniforms.uCycle.value = cycleMs;
    this.conductionUniforms.uPlaying.value = playing ? 1 : 0;

    let phaseText = '';
    if (playing && this.capabilities.hasConduction) {
      const places = this.conductionNodes.map((n) => ({ ...n, anchor: this.movedPoint(n.anchor) }));
      const sample = sampleConduction(places, tMs);
      if (this.pulseMesh) {
        if (sample) this.pulseMesh.position.set(...sample.position);
        this.pulseMesh.visible = !!sample && !r.showConduction; // the modelled system glows along instead
      }
      const timing = buildEcgTiming(r.bpm, this.conductionNodes);
      const stage = conductionStageAt(this.conductionNodes, tMs, timing.qrsOffMs);
      if (stage) {
        phaseText = phaseCaptionForKey(stage, lang);
      } else {
        phaseText = tMs < timing.tEndMs
          ? (lang === 'ru' ? 'Реполяризация (T)' : 'Repolarisation (T)')
          : (lang === 'ru' ? 'Диастола' : 'Diastole');
      }
    } else if (this.pulseMesh) {
      this.pulseMesh.visible = false;
    }

    // Recolor wavefront & streamlines (either live at tMs, or at resting/current snapshot when paused)
    const sol = this.activeSolution;
    const rgb = [0, 0, 0];
    if (this.waves) this._paintWaves(r);
    if (r.wavefront && sol) {
      for (const [mesh, times] of sol.meshTimes.entries()) {
        const colAttr = mesh.geometry.attributes.color;
        if (!colAttr) continue;
        const arr = colAttr.array;
        for (let i = 0; i < times.length; i++) {
          let intensity = 0;
          if (playing && Number.isFinite(times[i])) {
            let tSince = tMs - times[i];
            if (tSince < 0) tSince += cycleMs;
            intensity = wavefrontIntensity(tSince);
          }
          sampleWavefrontScheme(r.wavefrontScheme, intensity, rgb);
          arr[i * 3] = rgb[0]; arr[i * 3 + 1] = rgb[1]; arr[i * 3 + 2] = rgb[2];
        }
        colAttr.needsUpdate = true;
      }
    }

    if (r.streamlines && sol && this.streamlineLines) {
      const colAttr = this.streamlineLines.geometry.attributes.color;
      const arr = colAttr.array;
      const acts = sol.streamlines.activation;
      for (let i = 0; i < acts.length; i++) {
        let intensity = 0;
        if (playing && Number.isFinite(acts[i])) {
          let tSince = tMs - acts[i];
          if (tSince < 0) tSince += cycleMs;
          intensity = wavefrontIntensity(tSince);
        }
        sampleWavefrontScheme(r.wavefrontScheme, intensity, rgb);
        arr[i * 3] = rgb[0]; arr[i * 3 + 1] = rgb[1]; arr[i * 3 + 2] = rgb[2];
      }
      colAttr.needsUpdate = true;
    }

    return { phaseText };
  }

  /** Adjusts untextured lead/text contrast for light vs dark viewport background. */
  setTheme(dark) {
    const col = dark ? 0xe8edf3 : 0x3b444f;
    for (const m of this.untexturedLeadMaterials) {
      m.color.setHex(col);
      m.needsUpdate = true;
    }
  }

  /** Meshes that count as visible heart tissue for anatomy-pin occlusion raycasting. */
  visibleHeartMeshes() {
    const out = [];
    for (const role of ['outer', 'cutaway', 'coronary', 'conduction']) {
      for (const m of this.meshesByRole[role]) if (m.visible) out.push(m);
    }
    return out;
  }
}
