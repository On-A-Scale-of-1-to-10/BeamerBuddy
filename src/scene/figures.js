// Bundled audience figures: 8 people in 4 poses (from scripts/shrink-people.sh). Display only: shadow checks still use capsules.
// Until they load, and for types with no matching pose, objects.js draws the simple shapes.
const POSE = { standing: 'stand_idle', arms: 'stand_arms_up', chair: 'sit_chair', floor: 'sit_floor' };
const WHO = ['f_young_b', 'f_young_h', 'f_mid_d', 'f_old_f', 'm_young_a', 'm_mid_c', 'm_old_e', 'm_tall_g'];
const FIG = {}; // 'who__pose' -> { geo, h }
// the SketchUp export keeps the simple shapes: one colour per figure and a small file even with hundreds of people
export const figOpt = { off: false };
export const figMat = new THREE.MeshLambertMaterial({ vertexColors: true });
figMat.userData.shared = true;

/* the same person keeps the same look across redraws */
export function figureFor(h) {
  const pose = POSE[h.type];
  if (!pose || figOpt.off) return null;
  let n = 0;
  for (const c of String(h.id)) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return FIG[WHO[n % WHO.length] + '__' + pose] || null;
}

/* one mesh per figure, colours baked into the vertices, feet at y = 0 */
export function mergeFigure(scene) {
  scene.updateMatrixWorld(true);
  const pos = [],
    nrm = [],
    col = [],
    idx = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    const m = /^flat_([0-9a-f]{6})$/i.exec(o.material.name || '');
    const c = m ? new THREE.Color('#' + m[1]) : o.material.color;
    // the body sits just under the clothes, and simplifying lets it poke through; pull it in 1 cm
    const inset = /generic/.test(o.name) ? 0.01 : 0;
    const base = pos.length / 3,
      P = g.attributes.position,
      N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i) - N.getX(i) * inset, P.getY(i) - N.getY(i) * inset, P.getZ(i) - N.getZ(i) * inset);
      nrm.push(N.getX(i), N.getY(i), N.getZ(i));
      col.push(c.r, c.g, c.b);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    else for (let i = 0; i < P.count; i++) idx.push(base + i);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(0, -bb.min.y, 0);
  geo.userData.shared = true;
  return { geo, h: bb.max.y - bb.min.y };
}

export async function loadFigures() {
  if (!THREE.GLTFLoader) return;
  const names = WHO.flatMap((w) => Object.values(POSE).map((p) => w + '__' + p));
  await Promise.all(
    names.map(async (n) => {
      const u8 = (await import(`./people/${n}.glb`)).default;
      const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      const scene = await new Promise((res, rej) => new THREE.GLTFLoader().parse(buf, '', (g) => res(g.scene), rej));
      FIG[n] = mergeFigure(scene);
    }),
  );
}
