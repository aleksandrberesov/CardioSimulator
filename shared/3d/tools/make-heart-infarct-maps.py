"""
Derives the three infarct sidecar maps for the bundled 3D heart's UV atlas.

    heart.healthy.jpg  the model's own base-colour atlas (what renders at progress 0)
    heart.mask.png     WHERE necrosis can appear
    heart.infarct.jpg  what that tissue looks like fully necrotic

The app blends these as `lerp(healthy, infarct, mask * progress)` (see
CardioSimulator.Core/Domain/InfarctTextureBlender.cs) and also samples the mask to decide which
vertices are non-conducting scar for the depolarisation wavefront.

WHY THIS EXISTS. The maps are keyed to the model's UV layout, so they cannot survive a model swap:
maps painted for one heart land on random places on the next. Rather than hand-paint a new blob,
this derives the mask from the MESH — an anterior-apical (LAD / anteroseptal) territory projected
through the UVs — so it lands on the right anatomy whatever the artist did with the atlas.

heart.mask.png is the STAND-IN of asset-spec-3d-heart.md §7 for viewers without the territory atlas
(§6): one fixed territory instead of a choice by artery. make-heart-territories.py builds the atlas.
See §17 of that spec.

Needs Python 3 with numpy + Pillow (not part of the app build — this is a one-shot asset step):

    py -m pip install numpy pillow
    py shared/3d/tools/make-heart-infarct-maps.py

It reads shared/3d/heart.glb and writes the three maps beside it.
"""

import io
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from heartmaps import HEART_MESHES, coronary_meshes, read_glb, skin_world, triangle_pixels

MODELS = Path(__file__).resolve().parent.parent
GLB = MODELS / "heart.glb"

SIZE = 2048                  # must match the model's base-colour atlas

def base_colour_atlas(gltf, blob, mesh_name):
    """The mesh's embedded base-colour texture, as an RGB array."""
    for node in gltf["nodes"]:
        m = node.get("mesh")
        if m is None or gltf["meshes"][m].get("name") != mesh_name:
            continue
        prim = gltf["meshes"][m]["primitives"][0]
        material = gltf["materials"][prim["material"]]
        tex = material["pbrMetallicRoughness"]["baseColorTexture"]["index"]
        image = gltf["images"][gltf["textures"][tex]["source"]]
        view = gltf["bufferViews"][image["bufferView"]]
        off = view.get("byteOffset", 0)
        png = blob[off:off + view["byteLength"]]
        return np.asarray(Image.open(io.BytesIO(png)).convert("RGB")).astype(np.float32)
    sys.exit(f"no base-colour texture on {mesh_name!r}")


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def territory_weight(V, T):
    """Per-vertex 0..1 weight for the anterior-apical (LAD) territory."""
    # Ventricular gate: the AV plane sits at about y = 0.017 (the model's AV-node anchor), so fade
    # the territory out above it and leave the atria and great vessels healthy.
    gate = smoothstep(0.020, -0.005, V[:, 1])

    # Per-vertex normals, so the territory stays on the wall it starts on instead of wrapping round
    # to the posterior surface (the heart is only ~90 mm deep).
    face = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    vn = np.zeros_like(V)
    for k in range(3):
        np.add.at(vn, T[:, k], face)
    vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)
    facing = smoothstep(-0.15, 0.45, vn @ np.array([0.30, -0.25, 0.92]))

    # Seed on the anterior wall just above the apex. The apex is always LV, so a patch centred there
    # is the anterior LV wall whichever way round the model happens to be built.
    vent = V[V[:, 1] < 0.005]
    apex = vent[vent[:, 1].argmin()]
    front = vent[(vent[:, 2] - 0.8 * vent[:, 1]).argmax()]
    seed = 0.45 * apex + 0.55 * front
    print(f"  apex={np.round(apex, 4)} front={np.round(front, 4)} seed={np.round(seed, 4)}")

    d = np.linalg.norm(V - seed, axis=1)
    return smoothstep(0.055, 0.020, d) * gate * facing  # solid inside 20 mm, feathered out by 55 mm


def rasterise(weight, uv, T):
    """Paints the per-vertex weight through the UV atlas."""
    mask = np.zeros((SIZE, SIZE), np.float32)
    U = np.clip(uv, 0, 1) * (SIZE - 1)   # glTF v = 0 is the top row, same as the app's decoder
    painted = 0
    for tri in T:
        p, w = U[tri], weight[tri]
        if w.max() < 0.004:
            continue
        hit = triangle_pixels(p, SIZE, SIZE, eps=-0.004)  # bleed a hair past the edge so UV islands close up
        if hit is None or not hit[-1].any():
            continue
        x0, y0, l0, l1, l2, inside = hit
        val = (l0 * w[0] + l1 * w[1] + l2 * w[2]).astype(np.float32)
        sub = mask[y0:y0 + val.shape[0], x0:x0 + val.shape[1]]
        np.maximum(sub, np.where(inside, np.clip(val, 0, 1), 0), out=sub)
        painted += 1
    print(f"  rasterised {painted} triangles")

    img = Image.fromarray((np.clip(mask, 0, 1) * 255).astype(np.uint8), "L")
    img = img.filter(ImageFilter.MaxFilter(5))       # dilate over UV seams so islands meet up
    img = img.filter(ImageFilter.GaussianBlur(3))    # soft necrosis border
    return img


def necrotic(healthy):
    """Dark, desaturated, dusky myocardium with the patchy look of a transmural infarct."""
    lum = healthy @ np.array([0.299, 0.587, 0.114], np.float32)
    out = 0.30 * healthy + 0.70 * np.repeat(lum[:, :, None], 3, axis=2)
    out *= np.array([0.42, 0.34, 0.40], np.float32)

    rng = np.random.default_rng(20260921)            # fixed seed: reruns reproduce the same map
    noise = (rng.random((SIZE // 16, SIZE // 16)) * 255).astype(np.uint8)
    noise = np.asarray(Image.fromarray(noise, "L")
                       .resize((SIZE, SIZE), Image.BICUBIC)
                       .filter(ImageFilter.GaussianBlur(6))).astype(np.float32) / 255.0
    return np.clip(out * (0.80 + 0.40 * noise)[:, :, None], 0, 255)


def main():
    gltf, blob = read_glb(GLB)
    names = HEART_MESHES + coronary_meshes(gltf)
    V, T, uv = skin_world(gltf, blob, names)
    print(f"{' + '.join(HEART_MESHES)} + {len(names) - len(HEART_MESHES)} coronary meshes: "
          f"{len(V)} verts, {len(T)} tris")

    weight = territory_weight(V, T)
    print(f"  weight >0.5 on {100 * (weight > 0.5).mean():.1f}% of verts")

    mask = rasterise(weight, uv, T)
    coverage = np.asarray(mask).astype(np.float32) / 255.0
    print(f"  atlas coverage >0.5: {100 * (coverage > 0.5).mean():.2f}%")

    healthy = base_colour_atlas(gltf, blob, HEART_MESHES[0])
    if healthy.shape[:2] != (SIZE, SIZE):
        sys.exit(f"base-colour atlas is {healthy.shape[:2]}, expected {(SIZE, SIZE)}")

    Image.fromarray(healthy.astype(np.uint8)).save(
        MODELS / "heart.healthy.jpg", quality=95, subsampling=0)
    Image.fromarray(necrotic(healthy).astype(np.uint8)).save(
        MODELS / "heart.infarct.jpg", quality=95, subsampling=0)
    mask.save(MODELS / "heart.mask.png")
    print(f"wrote heart.healthy.jpg / heart.infarct.jpg / heart.mask.png to {MODELS}")


if __name__ == "__main__":
    main()
