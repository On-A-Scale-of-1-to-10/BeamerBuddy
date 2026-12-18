// Bundled audience figures: 8 people in 4 poses (from scripts/shrink-people.mjs). Display only: shadow checks still use capsules.
// Until they load, and for types with no matching pose, objects.js draws the simple shapes.
const POSE = { standing: 'stand_idle', arms: 'stand_arms_up', chair: 'sit_chair', floor: 'sit_floor' };
const WHO = ['f_young_b', 'f_young_h', 'f_mid_d', 'f_old_f', 'm_young_a', 'm_mid_c', 'm_old_e', 'm_tall_g'];
const FIG = {}; // 'who__pose' -> { geo, far, h }: full detail, and a light version for people further than FAR from the camera
export const FAR = 7;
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

// the files store positions as 8- or 16-bit whole numbers; three r128 leaves them unscaled when read on the CPU
const NORM = { Int8Array: 127, Uint8Array: 255, Int16Array: 32767, Uint16Array: 65535 };
function floatPos(a) {
  const d = a.normalized ? NORM[a.array.constructor.name] : 1,
    out = [];
  for (let i = 0; i < a.count; i++) out.push(a.getX(i) / d, a.getY(i) / d, a.getZ(i) / d);
  return new THREE.Float32BufferAttribute(out, 3);
}

/* one mesh per figure, colours baked into the vertices, smooth normals, feet at y = 0 */
export function mergeFigure(scene) {
  scene.updateMatrixWorld(true);
  const pos = [],
    nrm = [],
    col = [],
    idx = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', floatPos(o.geometry.attributes.position));
    g.setIndex(o.geometry.index);
    g.applyMatrix4(o.matrixWorld);
    g.computeVertexNormals();
    const m = /^flat_([0-9a-f]{6})$/i.exec(o.material.name || '');
    const c = m ? new THREE.Color('#' + m[1]) : o.material.color;
    const base = pos.length / 3,
      P = g.attributes.position,
      N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      nrm.push(N.getX(i), N.getY(i), N.getZ(i));
      col.push(c.r, c.g, c.b);
    }
    for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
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
  if (!THREE.GLTFLoader || !window.MeshoptDecoder) return;
  const loader = new THREE.GLTFLoader().setMeshoptDecoder(window.MeshoptDecoder);
  const names = WHO.flatMap((w) => Object.values(POSE).map((p) => w + '__' + p));
  await Promise.all(
    names.map(async (n) => {
      const read = async (file) => {
        const u8 = (await import(`./people/${file}.glb`)).default;
        const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
        return mergeFigure(await new Promise((res, rej) => loader.parse(buf, '', (g) => res(g.scene), rej)));
      };
      const [near, far] = await Promise.all([read(n), read(n + '__far')]);
      FIG[n] = { ...near, far: far.geo };
    }),
  );
}
