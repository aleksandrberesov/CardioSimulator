// Writes heart.hypertrophy.json: how the wall of each ventricle gets thicker (plan
// Docs/plans/2026-12-3d-window-ecg-and-orchestra.md, question Q10: the wall has to look thicker, of the left
// ventricle, the right or both). Run it again after a change of heart.glb or heart.territories.*:
//
//   node shared/3d/tools/make-heart-hypertrophy.mjs
//
// The model is a surface, so a thicker wall is its outer side moved out and its inner side moved in. That is worked
// out once, here, on the skin of the cut heart, which has both sides, and written as a list of places with a
// shift for a full hypertrophy of the left and of the right ventricle. The apps move every layer of the heart by the
// shifts of the places near each vertex (wallShift() of the runtime), so the layers, the cut faces and the vessels stay
// together, whatever order an importer puts the vertices in.
//
//   - Which muscle is whose: the supply zones (heart.territories.*). The zone RIGHT_VENTRICLE is the right ventricle,
//     every other zone, with the septum of `interior`, the left. The atria and the great vessels have none and stay.
//   - The faces of the cut are not a side of the wall: they take their shift from the edges, so they get wider.
//   - The inner side never moves by more than a third of the way to the muscle across the cavity.
//   - Nor so unevenly that the skin folds over itself: in the narrow places between the trabeculae it moves less.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { infarctReach, nearestPointFinder, parseHypertrophy, parseInterior, parseTerritories, wallShift } from '../runtime/cardiosim3d.js';
import { decodePng, readAccessor, readGlb } from '../runtime/gltf-reader.mjs';

const OUTER_MM = { left: 2.2, right: 1.6 };   // how far the outer side moves out
const INNER_MM = { left: 5.0, right: 3.4 };   // and the inner side in: a wall of 9 mm becomes one of about 16
const BORDER_M = 0.007;                       // over which the shift fades beside the ventricle
const FACE_CM2 = 3;                           // a plane with more of the skin in it than this is a face of the cut
const SMOOTH_PASSES = 60;                     // about 1 cm along the wall
const SHIFT_PASSES = 12;
const SPACING_M = 0.0026;                     // between the places that are kept
const RADIUS_MM = 7;                          // how far a place is felt
const FOLD_ROUNDS = 60;                       // at most, to take the folds out
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

const model = readGlb(readFileSync(here('../heart.glb')));
function meshOf(name) {
  const { json } = model;
  const primitive = json.meshes.find((m) => m.name === name).primitives[0];
  const flat = (accessor) => Float32Array.from(readAccessor(model, accessor).flat?.() ?? readAccessor(model, accessor));
  return {
    positions: flat(primitive.attributes.POSITION), normals: flat(primitive.attributes.NORMAL), uv: flat(primitive.attributes.TEXCOORD_0),
    indices: Int32Array.from(readAccessor(model, primitive.indices)), targets: primitive.targets.map((t) => flat(t.POSITION)),
  };
}
const skin = meshOf('heart_real_myocardium'), cut = meshOf('heart_cutaway_myocardium');
const at = (a, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// ---- whose muscle
const territoriesRaw = readFileSync(here('../heart.territories.json'), 'utf8');
const zones = parseTerritories(territoriesRaw), interior = parseInterior(territoriesRaw);
const codes = new Map(zones.map((z) => [z.code, z]));
const mainOf = (code) => { const z = codes.get(code); return z ? z.parent ?? z.code : null; };
const atlas = decodePng(readFileSync(here('../heart.territories.png')));
const byColour = new Map(zones.map((z) => [z.colour.join(), z.code]));
const zoneAt = (u, v) => {
  const x = Math.min(atlas.width - 1, Math.floor((u - Math.floor(u)) * atlas.width));
  const y = Math.min(atlas.height - 1, Math.floor((v - Math.floor(v)) * atlas.height));
  const k = (y * atlas.width + x) * atlas.channels;
  return mainOf(byColour.get([atlas.data[k], atlas.data[k + 1], atlas.data[k + 2]].join()));
};
// On the edge of a UV island a vertex can fall on a pixel beside it: look into its triangles, as the runtime does for
// the infarct, and take the zone most of them name.
const votes = Array.from({ length: skin.uv.length / 2 }, () => new Map());
for (let t = 0; t < skin.indices.length; t += 3) {
  const tri = [skin.indices[t], skin.indices[t + 1], skin.indices[t + 2]];
  const middle = [0, 1].map((c) => tri.reduce((sum, v) => sum + skin.uv[v * 2 + c], 0) / 3);
  for (const v of tri) {
    const zone = zoneAt(...[0, 1].map((c) => 0.6 * skin.uv[v * 2 + c] + 0.4 * middle[c]));
    votes[v].set(zone, (votes[v].get(zone) ?? 0) + 1);
  }
}
const muscle = [...skin.positions];
const side = votes.map((v) => [...v].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null);
for (const { code, position } of interior) { muscle.push(...position); side.push(mainOf(code)); }
const count = (f) => side.filter(f).length;
console.log(`muscle: ${count((z) => z && z !== 'RIGHT_VENTRICLE')} places left, ${count((z) => z === 'RIGHT_VENTRICLE')} right, ${count((z) => !z)} neither`);
const reachOf = (f) => infarctReach(Float32Array.from(muscle), Uint8Array.from(side.map((z) => (f(z) ? 1 : 0))), BORDER_M)(cut.positions);
const reach = { left: reachOf((z) => z && z !== 'RIGHT_VENTRICLE'), right: reachOf((z) => z === 'RIGHT_VENTRICLE') };

// ---- the triangles of the cut heart, its vertices welded by place
const vertexCount = cut.positions.length / 3;
const welded = new Int32Array(vertexCount), weldKeys = new Map(), points = [];
for (let i = 0; i < vertexCount; i++) {
  const p = at(cut.positions, i), key = p.map((v) => Math.round(v / 2e-5)).join();
  if (!weldKeys.has(key)) { weldKeys.set(key, points.length); points.push(p); }
  welded[i] = weldKeys.get(key);
}
const triangles = [];
for (let t = 0; t < cut.indices.length; t += 3) {
  const v = [0, 1, 2].map((k) => welded[cut.indices[t + k]]);
  const [a, b, c] = v.map((k) => points[k]);
  const n = cross(sub(b, a), sub(c, a)), twice = Math.hypot(...n);
  if (twice < 1e-13) continue;
  const unit = n.map((x) => x / twice);
  triangles.push({ v, a, b, c, unit, area: twice / 2, face: false });
}

// ---- the faces of the cut: the few planes that most of the flat skin lies in. A curved wall is spread over many
const planes = [];
{
  const bins = new Map();
  for (const t of triangles) {
    const key = `${t.unit.map((v) => Math.round(v * 12)).join()}|${Math.round(dot(t.unit, t.a) / 0.0015)}`;
    const e = bins.get(key) ?? { area: 0, n: [0, 0, 0] };
    e.area += t.area;
    t.unit.forEach((v, k) => { e.n[k] += v * t.area; });
    bins.set(key, e);
  }
  const on = (t, n, d, tight) => dot(t.unit, n) > (tight ? 0.9985 : 0.985) && [t.a, t.b, t.c].every((p) => Math.abs(dot(n, p) - d) < (tight ? 0.00025 : 0.0006));
  for (const bin of [...bins.values()].sort((a, b) => b.area - a.area).slice(0, 12)) {
    let n = bin.n.map((v) => v / Math.hypot(...bin.n));
    // the plane itself: the direction and height most of the area of this bin agrees on
    const own = triangles.filter((t) => !t.face && dot(t.unit, n) > 0.98);
    let best = null;
    for (const seed of own.sort((a, b) => b.area - a.area).slice(0, 40)) {
      const d = dot(seed.unit, seed.a);
      const area = own.reduce((sum, t) => sum + (on(t, seed.unit, d, true) ? t.area : 0), 0);
      if (!best || area > best.area) best = { n: seed.unit, d, area };
    }
    if (!best || best.area * 1e4 < FACE_CM2) continue;
    let marked = 0;
    for (const t of triangles) if (!t.face && on(t, best.n, best.d, false)) { t.face = true; t.plane = planes.length; marked += t.area; }
    planes.push(best);
    console.log(`cut face: normal ${best.n.map((v) => v.toFixed(2))} at ${(best.d * 1000).toFixed(1)} mm, ${(marked * 1e4).toFixed(1)} cm2`);
  }
}

// A face can bend a little: it goes on over every triangle that continues it without an edge
{
  const byVertex = Array.from({ length: points.length }, () => []);
  triangles.forEach((t, k) => { for (const v of t.v) byVertex[v].push(k); });
  const queue = [...triangles.keys()].filter((k) => triangles[k].face);
  const before = queue.length;
  let grown = 0;
  while (queue.length) {
    const from = triangles[queue.pop()], plane = planes[from.plane];
    for (const v of from.v) for (const k of byVertex[v]) {
      const t = triangles[k];
      if (t.face || dot(t.unit, from.unit) < 0.985 || dot(t.unit, plane.n) < 0.92) continue;
      if ([t.a, t.b, t.c].some((p) => Math.abs(dot(plane.n, p) - plane.d) > 0.005)) continue;
      t.face = true;
      t.plane = from.plane;
      grown++;
      queue.push(k);
    }
  }
  console.log(`faces: ${before} triangles, ${grown} more where they bend`);
}

// ---- which way each side of the wall faces: the normals, smoothed along the wall so that its folds move together
const neighbours = Array.from({ length: points.length }, () => new Set());
let facing = points.map(() => [0, 0, 0]);
for (const t of triangles) {
  if (t.face) continue;
  for (let k = 0; k < 3; k++) {
    neighbours[t.v[k]].add(t.v[(k + 1) % 3]).add(t.v[(k + 2) % 3]);
    for (let c = 0; c < 3; c++) facing[t.v[k]][c] += t.unit[c] * t.area;
  }
}
facing = facing.map((n) => { const l = Math.hypot(...n); return l > 0 ? n.map((v) => v / l) : n; });
for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
  facing = facing.map((n, i) => {
    const sum = [...n];
    for (const j of neighbours[i]) for (let c = 0; c < 3; c++) sum[c] += facing[j][c];
    return sum.map((v) => v / (neighbours[i].size + 1));
  });
}

// ---- the shift of every place kept
const outside = nearestPointFinder(skin.positions);
/** How far it is from p along n to the skin across the cavity, m (up to `limit`). */
function clearance(p, n, limit = 0.03) {
  let best = limit;
  for (const { a, b, c, unit } of triangles) {
    const back = dot(unit, n);
    if (back > -0.05) continue; // only muscle that looks back
    if (Math.abs(a[0] - p[0]) > limit || Math.abs(a[1] - p[1]) > limit || Math.abs(a[2] - p[2]) > limit) continue;
    const s = dot(unit, sub(a, p)) / back;
    if (s < 1e-4 || s >= best) continue;
    const q = [p[0] + n[0] * s, p[1] + n[1] * s, p[2] + n[2] * s];
    if (dot(cross(sub(b, a), sub(q, a)), unit) >= 0 && dot(cross(sub(c, b), sub(q, b)), unit) >= 0 && dot(cross(sub(a, c), sub(q, c)), unit) >= 0) best = s;
  }
  return best;
}
const leaflet = (i) => [2, 3].some((k) => cut.targets[k] && Math.hypot(...at(cut.targets[k], i)) > 0.0005);
const taken = new Set();
const places = [];
const widest = { left: 0, right: 0 };
const first = new Int32Array(points.length).fill(-1);
for (let i = vertexCount - 1; i >= 0; i--) first[welded[i]] = i;
// The shift of every welded vertex of a side of the wall, then smoothed once more: how far it goes changes at the
// edges (outer and inner side, valves, narrow places), and must not do so from one vertex to the next
const nearestMuscle = nearestPointFinder(muscle);
let shifts = points.map((p, w) => {
  const length = Math.hypot(...facing[w]);
  if (!neighbours[w].size || length < 1e-3) return [0, 0, 0, 0, 0, 0];
  const i = first[w], n = facing[w].map((v) => v / length);
  const o = outside(...p);
  const isOuter = Math.hypot(...sub(p, at(skin.positions, o))) < 0.0022 && dot(n, at(skin.normals, o)) > 0.3;
  const share = { left: reach.left[i], right: reach.right[i] };
  if (leaflet(i) || (share.left < 0.01 && share.right < 0.01)) return [0, 0, 0, 0, 0, 0];
  // The inner side of an atrium or a great vessel lies nearer to a place without a zone than to the ventricle: it stays
  if (!isOuter && side[nearestMuscle(...p)] === null) return [0, 0, 0, 0, 0, 0];
  const room = isOuter ? Infinity : clearance(p, n) * 1000 / 3;
  return ['left', 'right'].flatMap((who) => {
    const mm = Math.min(isOuter ? OUTER_MM[who] : INNER_MM[who], room) * share[who];
    widest[who] = Math.max(widest[who], mm);
    return n.map((v) => v * mm);
  });
});
// An edge of the cut moves within its plane, or the face would bulge
const edgeOf = points.map(() => new Map());
for (const t of triangles) if (t.face) for (const v of t.v) {
  const sum = edgeOf[v].get(t.plane) ?? [0, 0, 0];
  edgeOf[v].set(t.plane, sum.map((x, c) => x + t.unit[c] * t.area));
}
const edgeNormals = edgeOf.map((m) => [...m.values()].map((n) => n.map((x) => x / Math.hypot(...n))));
const within = (q, w) => {
  const out = [...q];
  for (let round = 0; round < 3; round++) for (const n of edgeNormals[w]) for (const k of [0, 3]) {
    const off = out[k] * n[0] + out[k + 1] * n[1] + out[k + 2] * n[2];
    for (let c = 0; c < 3; c++) out[k + c] -= off * n[c];
  }
  return out;
};
shifts = shifts.map(within);
for (let pass = 0; pass < SHIFT_PASSES; pass++) {
  shifts = shifts.map((q, i) => {
    if (!neighbours[i].size) return q;
    const sum = [...q];
    for (const j of neighbours[i]) for (let c = 0; c < 6; c++) sum[c] += shifts[j][c];
    return within(sum.map((v) => v / (neighbours[i].size + 1)), i);
  });
}
points.forEach((p, w) => {
  if (!neighbours[w].size) return;
  const key = `${p.map((v) => Math.floor(v / SPACING_M)).join()}|${facing[w].map((v) => Math.sign(Math.round(v))).join()}`;
  if (taken.has(key)) return;
  taken.add(key);
  places.push([...p.map((v) => v * 1000), ...shifts[w]].map((v) => Math.round(v * 100) || 0));
});
// Far from every ventricle nothing moves: those places are not needed
const moving = places.filter((q) => q.slice(3).some(Boolean));
const near = nearestPointFinder(moving.flatMap((q) => q.slice(0, 3)));
let kept = places.filter((q) => {
  if (q.slice(3).some(Boolean)) return true;
  const m = moving[near(q[0], q[1], q[2])];
  return Math.hypot(q[0] - m[0], q[1] - m[1], q[2] - m[2]) < 800;
});
// ---- no folds: where a triangle of the cut heart would turn over, the places around it move more alike and a little less
{
  const flat = Float32Array.from(points.flat());
  const real = triangles.filter((t) => t.area > 1e-9);
  const folds = () => {
    const shift = wallShift(parseHypertrophy({ version: 1, radiusMm: RADIUS_MM, places: kept }), flat);
    const found = new Set();
    for (const [l, r] of [[1, 0], [0, 1], [1, 1]]) for (const t of real) {
      const [a, b, c] = t.v.map((v) => [0, 1, 2].map((k) => flat[v * 3 + k] + l * shift.left[v * 3 + k] + r * shift.right[v * 3 + k]));
      const n = cross(sub(b, a), sub(c, a));
      if (dot(n, t.unit) < 0.1 * Math.hypot(...n)) found.add(t);
    }
    return [...found];
  };
  let found = folds();
  const before = found.length;
  let round = 0;
  for (; round < FOLD_ROUNDS && found.length; round++) {
    const middles = found.flatMap((t) => [0, 1, 2].map((c) => (t.a[c] + t.b[c] + t.c[c]) * 1000 / 3)); // mm, as in no other place here
    const nearFold = nearestPointFinder(middles);
    const close = kept.map((q) => { const m = nearFold(q[0] / 100, q[1] / 100, q[2] / 100) * 3; return Math.hypot(...[0, 1, 2].map((c) => q[c] / 100 - middles[m + c])) < 4; });
    kept = kept.map((q, i) => {
      if (!close[i]) return q;
      const sum = [0, 0, 0, 0, 0, 0];
      let n = 0;
      for (const other of kept) {
        if (Math.hypot(q[0] - other[0], q[1] - other[1], q[2] - other[2]) > 400) continue;
        for (let c = 0; c < 6; c++) sum[c] += other[c + 3];
        n++;
      }
      return [...q.slice(0, 3), ...q.slice(3).map((v, c) => Math.round(0.97 * (v + sum[c] / n) / 2) || 0)];
    });
    found = folds();
  }
  console.log(`folds: ${before} triangles turned over, ${found.length} after ${round} rounds`);
}
console.log(`${kept.length} places (${moving.length} move); most: left ${widest.left.toFixed(1)} mm, right ${widest.right.toFixed(1)} mm`);

const out = `{
  "version": 1,
  "about_en": "Written by tools/make-heart-hypertrophy.mjs: how the wall of a ventricle gets thicker. Each place is [x, y, z, left dx, dy, dz, right dx, dy, dz] in units of 0.01 mm of the model at rest: the shift of the muscle there for a full hypertrophy of the left and of the right ventricle. Between places the apps mix those within \`radiusMm\` (wallShift of the runtime). Do not edit by hand.",
  "about_ru": "Записано tools/make-heart-hypertrophy.mjs: как утолщается стенка желудочка. Каждое место — [x, y, z, левый dx, dy, dz, правый dx, dy, dz] в сотых долях мм модели в покое: сдвиг миокарда при полной гипертрофии левого и правого желудочка. Между местами приложения смешивают те, что ближе \`radiusMm\` (wallShift в runtime). Вручную не править.",
  "radiusMm": ${RADIUS_MM},
  "places": [
${kept.map((q) => `    [${q.join(', ')}]`).join(',\n')}
  ]
}
`;
JSON.parse(out);
writeFileSync(here('../heart.hypertrophy.json'), out, 'utf8');
console.log(`heart.hypertrophy.json: ${(out.length / 1024).toFixed(0)} KB`);
