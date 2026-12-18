// Shrinks the full-size figures in assets/models (git-ignored) to the small copies the app bundles, in src/scene/people.
// Run from the repo root: node scripts/shrink-people.mjs
// The body under the clothes and hair is never seen, so it is deleted; that frees the budget to keep faces and hands
// at almost full detail, and nothing can poke through the clothes. Clothes, hair and shoes are simplified.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, meshopt, prune, simplifyPrimitive, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { readdirSync } from 'node:fs';

const POSES = ['stand_idle', 'stand_arms_up', 'sit_chair', 'sit_floor'];
const BODY = /generic/;
const SMALL = /eyebrow|eyelash|low-poly/; // brows, lashes and eyes: tiny already, kept as they are
const EYES = /low-poly/; // the bare eyeballs read as blank and grey; dark brown reads as eyes
// two versions of each figure: full detail for people near the camera, a light one for crowds further off.
// error is how far the simplified surface may stray, as a fraction of each part's own size; drop removes parts outright
const LEVELS = [
  { suffix: '', error: { body: 0.0004, shoe: 0.01, other: 0.004 } },
  { suffix: '__far', error: { body: 0.006, shoe: 0.03, other: 0.015 }, drop: /eyebrow|eyelash/ },
];
// a body point is under clothes or hair when, looking straight out from the skin, one is within REACH (m)
const REACH = 0.025,
  CELL = 0.012,
  MARGIN = 3; // triangles

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
// meshopt-compressed: the app reads them with three's meshopt decoder
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

/* world-space positions (w = 1) or directions (w = 0) of a primitive attribute */
function world(node, prim, attr, w) {
  const m = node.getWorldMatrix(),
    a = prim.getAttribute(attr),
    out = [],
    v = [0, 0, 0];
  for (let i = 0; i < a.getCount(); i++) {
    a.getElement(i, v);
    const p = [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + w * m[12 + r]);
    if (!w) {
      const l = Math.hypot(...p) || 1;
      p.forEach((_, r) => (p[r] /= l));
    }
    out.push(p);
  }
  return out;
}

const cell = (p) => p.map((c) => Math.floor(c / CELL));
function coveredMask(body, normals, cover) {
  const grid = new Set(cover.map((p) => cell(p).join(',')));
  return body.map((p, i) => {
    const n = normals[i];
    for (let s = CELL; s <= REACH; s += CELL / 2) {
      if (grid.has(cell(p.map((c, r) => c + n[r] * s)).join(','))) return true;
    }
    return false;
  });
}

let total = 0,
  n = 0;
for (const f of readdirSync('assets/models'))
  for (const { suffix, error: ERROR, drop } of LEVELS) {
    if (!POSES.some((p) => f.endsWith('__' + p + '.glb'))) continue;
    const doc = await io.read('assets/models/' + f);
    await doc.transform(weld());
    const nodes = doc
      .getRoot()
      .listNodes()
      .filter((n) => n.getMesh());
    const cover = nodes
      .filter((n) => !BODY.test(n.getMesh().getName()) && !SMALL.test(n.getMesh().getName()))
      .flatMap((n) =>
        n
          .getMesh()
          .listPrimitives()
          .flatMap((p) => world(n, p, 'POSITION', 1)),
      );
    for (const node of nodes) {
      const name = node.getMesh().getName();
      if (drop && drop.test(name)) {
        node.getMesh().dispose();
        continue;
      }
      for (const prim of node.getMesh().listPrimitives()) {
        if (BODY.test(name)) {
          const hid = coveredMask(world(node, prim, 'POSITION', 1), world(node, prim, 'NORMAL', 0), cover);
          const idx = prim.getIndices().getArray(),
            keep = [];
          // keep a margin of skin a few triangles wide where clothes or hair end, so no gap opens at collars and hairlines
          for (let ring = 0; ring < MARGIN; ring++) {
            const show = new Set();
            for (let t = 0; t < idx.length; t += 3)
              if (!(hid[idx[t]] && hid[idx[t + 1]] && hid[idx[t + 2]]))
                show
                  .add(idx[t])
                  .add(idx[t + 1])
                  .add(idx[t + 2]);
            show.forEach((v) => (hid[v] = false));
          }
          for (let t = 0; t < idx.length; t += 3)
            if (!(hid[idx[t]] && hid[idx[t + 1]] && hid[idx[t + 2]])) keep.push(idx[t], idx[t + 1], idx[t + 2]);
          prim.getIndices().setArray(new Uint32Array(keep));
          compactPrimitive(prim);
        }
        if (EYES.test(name)) prim.getMaterial().setBaseColorFactor([0.07, 0.055, 0.05, 1]).setName('flat_120e0d');
        prim.setAttribute('NORMAL', null); // the app works out smooth normals itself
        if (SMALL.test(name)) continue;
        const error = BODY.test(name) ? ERROR.body : /shoe/.test(name) ? ERROR.shoe : ERROR.other;
        simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: 0, error });
      }
    }
    await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    const out = await io.writeBinary(doc);
    await io.write('src/scene/people/' + f.replace('.glb', suffix + '.glb'), doc);
    total += out.byteLength;
    n++;
  }
console.log(`${n} figures, ${(total / 1e6).toFixed(2)} MB`);
