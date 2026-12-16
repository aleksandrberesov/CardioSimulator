// Node-side readers for the asset tests: the binary glTF container, accessors, node transforms, and
// image headers and pixels. The viewers do not use this file (they load models through Three.js).
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

/** Parses a .glb (path or Buffer) into { version, json, bin }. */
export function readGlb(src) {
  const buf = typeof src === 'string' ? readFileSync(src) : src;
  if (buf.subarray(0, 24).toString('ascii') === 'version https://git-lfs.') {
    throw new Error('this .glb is only a Git LFS pointer: run `git lfs install`, then `git lfs pull`');
  }
  if (buf.subarray(0, 4).toString('ascii') !== 'glTF') throw new Error('not a binary glTF (.glb) file');
  let off = 12, json = null, bin = null;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off);
    const kind = buf.subarray(off + 4, off + 8).toString('ascii');
    off += 8;
    if (kind === 'JSON') json = JSON.parse(buf.subarray(off, off + len).toString('utf8'));
    else if (kind === 'BIN\0') bin = buf.subarray(off, off + len);
    off += len;
  }
  return { version: buf.readUInt32LE(4), json, bin };
}

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const KINDS = {
  5120: [Int8Array, 1, 'getInt8'],
  5121: [Uint8Array, 1, 'getUint8'],
  5122: [Int16Array, 2, 'getInt16'],
  5123: [Uint16Array, 2, 'getUint16'],
  5125: [Uint32Array, 4, 'getUint32'],
  5126: [Float32Array, 4, 'getFloat32'],
};

/** An accessor of a readGlb() model as a flat typed array, de-interleaving strided buffer views. */
export function readAccessor(model, index) {
  const acc = model.json.accessors[index];
  if (acc.sparse || acc.bufferView === undefined) throw new Error(`accessor ${index} is sparse or has no buffer view`);
  const bv = model.json.bufferViews[acc.bufferView];
  const comps = COMPONENTS[acc.type];
  const [TypedArray, size, get] = KINDS[acc.componentType] ?? [];
  if (!TypedArray) throw new Error(`unexpected componentType ${acc.componentType}`);
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? comps * size;
  const view = new DataView(model.bin.buffer, model.bin.byteOffset, model.bin.byteLength);
  const out = new TypedArray(acc.count * comps);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < comps; c++) out[i * comps + c] = view[get](base + i * stride + c * size, true);
  }
  return out;
}

/** Column-major 4x4 product a * b (glTF / Three.js order). */
export const mat4Mul = (a, b) => Array.from({ length: 16 }, (_, i) => {
  const c = Math.floor(i / 4), r = i % 4;
  return a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
});

/** A node's local transform: its `matrix` (3ds Max exports) or translation/rotation/scale (Blender exports). */
export function nodeLocalMatrix(node) {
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

export const transformPoint = (m, x, y, z) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];

/** Surface parts ({ positions, indices, matrix }) of every scene node that uses the named mesh. */
export function meshWorldParts(model, meshName) {
  const { json } = model;
  const meshIndex = json.meshes.findIndex((m) => m.name === meshName);
  const parts = [];
  const visit = (nodeIndex, parent) => {
    const node = json.nodes[nodeIndex];
    const world = mat4Mul(parent, nodeLocalMatrix(node));
    if (meshIndex >= 0 && node.mesh === meshIndex) {
      for (const prim of json.meshes[meshIndex].primitives) {
        parts.push({
          positions: readAccessor(model, prim.attributes.POSITION),
          indices: prim.indices === undefined ? null : readAccessor(model, prim.indices),
          matrix: world,
        });
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const root of json.scenes[json.scene ?? 0].nodes) visit(root, identity);
  return parts;
}

/** The bytes of an image embedded in the .glb (by image index). */
export function embeddedImage(model, imageIndex) {
  const img = model.json.images[imageIndex];
  if (img.bufferView === undefined) throw new Error(`image ${imageIndex} is not embedded (uri ${img.uri})`);
  const bv = model.json.bufferViews[img.bufferView];
  return model.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
}

/** { type, width, height } of a PNG or JPEG file, read from its header. */
export function imageSize(buf) {
  if (buf.readUInt32BE(0) === 0x89504e47) return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off++; continue; }
      const marker = buf[off + 1];
      const len = buf.readUInt16BE(off + 2);
      // SOFn frames carry the size; C4 (DHT), C8 (JPG) and CC (DAC) share the range but do not
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpeg', width: buf.readUInt16BE(off + 7), height: buf.readUInt16BE(off + 5) };
      }
      off += 2 + len;
    }
  }
  throw new Error('not a PNG or JPEG image');
}

/** Decodes an 8-bit, non-interlaced PNG into { width, height, channels, data } (palette expanded to RGB/RGBA). */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG image');
  let off = 8, width = 0, height = 0, depth = 0, colorType = 0, interlace = 0, palette = null, alpha = null;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      depth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') alpha = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (depth !== 8 || interlace !== 0) throw new Error(`unsupported PNG: bit depth ${depth}, interlace ${interlace}`);
  const raw = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!raw) throw new Error(`unsupported PNG colour type ${colorType}`);
  const src = inflateSync(Buffer.concat(idat));
  const rowBytes = width * raw;
  const px = new Uint8Array(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const filter = src[y * (rowBytes + 1)];
    const row = src.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    const out = px.subarray(y * rowBytes, (y + 1) * rowBytes);
    const prev = y > 0 ? px.subarray((y - 1) * rowBytes, y * rowBytes) : null;
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= raw ? out[i - raw] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= raw ? prev[i - raw] : 0;
      let v = row[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[i] = v & 0xff;
    }
  }
  if (colorType !== 3) return { width, height, channels: raw, data: px };
  const channels = alpha ? 4 : 3;
  const data = new Uint8Array(width * height * channels);
  for (let i = 0; i < width * height; i++) {
    const k = px[i];
    data[i * channels] = palette[k * 3];
    data[i * channels + 1] = palette[k * 3 + 1];
    data[i * channels + 2] = palette[k * 3 + 2];
    if (alpha) data[i * channels + 3] = k < alpha.length ? alpha[k] : 255;
  }
  return { width, height, channels, data };
}
