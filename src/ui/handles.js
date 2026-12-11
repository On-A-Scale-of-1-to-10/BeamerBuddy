// Handles over the 3D view. The aim dot sits where the selected projector's picture centre lands; drag it and the
// projector turns and tilts so the centre follows the pointer (in Top view it only turns). Arrows beside the lens move
// the projector along one axis each: up and down (Orbit view only), and along X and Z (stopping at walls, as the body
// drag does). Escape mid-drag puts it back as it was. Everything the handles do can also be typed in the card or the
// panel, so they are left out of the tab order.
import { aimAngles, alongAxis, heightOnVertical, turnAngle } from '../core/aim.js';
import { clamp } from '../core/units.js';
import { castRay, rayBegin, rayEnd } from '../scene/beams.js';
import { PJ, prep } from '../scene/compute.js';
import { ceilAt, startsInside } from '../scene/collide.js';
import { baseAt, lensPos, siteDims } from '../scene/geometry.js';
import { controls, view } from '../scene/three.js';
import { S, camera, setDraft, surfaces } from '../state/live.js';
import { camMode, ray, setMouse, slideTo } from './camera.js';
import { fmtLen } from '../state/bound.js';
import { $, el, toast } from './dom.js';
import { guideTool } from './guides.js';
import { dirty } from './loop.js';
import { measTool } from './measure.js';
import { drawTool } from './roomdraw.js';
import { applyAutoMount } from './mounting.js';
import { changed, render } from './panel.js';
import { crowdTool } from './panels/crowds.js';

/* metres along the beam to put the ring when the picture centre hits nothing */
const MISS = 10;
/* the dot's radius in pixels: a 28 px hit target */
const DOT_R = 14;
const LABEL = "Aim: drag where the picture's centre should land (or use Turn and Tilt in the card)";
const FAR = "Can't aim that far with this lens shift";
/* each arrow: its label, and the world direction from the lens it sits out along (and, for X and Z, moves along) */
const ARROWS = {
  height: { label: 'Height: drag up or down (or use Height in the card)', dir: { x: 0, y: 1, z: 0 } },
  x: { label: 'Move along X (side to side): drag (or type X in the Projectors panel)', dir: { x: 1, y: 0, z: 0 } },
  z: { label: 'Move along Z (front to back): drag (or type Z in the Projectors panel)', dir: { x: 0, y: 0, z: 1 } },
};
/* metres from the lens to put each arrow, and the least gap left under the ceiling */
const ARROW_OUT = 0.6,
  CEIL_GAP = 0.1;
/* the least on-screen distance, in pixels, from the lens to each arrow */
const MIN_PX = 40;
/* the held handle: { kind: 'aim' | 'height' | 'x' | 'z', p, id, btn, ... }, or null. The aim dot also keeps yaw, pitch,
   target, hint, pt, key, far, moved; the height arrow keeps h, grab, moved; the X and Z arrows keep x, z, L, t0, walls,
   moved */
export let handleDrag = null;
let dot,
  xy = null,
  cache = {};
/* per arrow kind: { btn, tag, xy } */
const arrows = {};
/* per projector id, how far along the beam a ring dropped in the sky was, so it stays where it was let go (view only,
   never saved) */
const missAt = new Map();
/* runs where this section ran before, in start-up order (called from main.js) */
export function initHandles() {
  const layer = $('#handles');
  dot = el('button', 'aimdot');
  dot.type = 'button';
  dot.tabIndex = -1;
  dot.hidden = true;
  dot.setAttribute('aria-label', LABEL);
  dot.title = LABEL;
  layer.append(dot);
  wire(dot, grab, move);
  for (const k in ARROWS) {
    const b = el('button', k === 'height' ? 'hhandle' : 'hhandle axis');
    b.type = 'button';
    b.tabIndex = -1;
    b.hidden = true;
    b.setAttribute('aria-label', ARROWS[k].label);
    b.title = ARROWS[k].label;
    b.append(el('span', 'hglyph'));
    const tag = el('span', 'hlabel');
    tag.setAttribute('aria-hidden', 'true');
    tag.hidden = true;
    b.append(tag);
    layer.append(b);
    arrows[k] = { btn: b, tag, xy: null };
    if (k === 'height') wire(b, grabHeight, moveHeight);
    else wire(b, (e) => grabAxis(k, e), moveAxis);
  }
  /* capture: Escape mid-drag is ours alone, before the card or a tool can take it */
  window.addEventListener(
    'keydown',
    (e) => {
      if (!handleDrag || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      release(true);
    },
    true,
  );
}
/* a handle button's press, move, release and cancel events */
function wire(btn, down, move) {
  btn.addEventListener('pointerdown', down);
  btn.addEventListener('pointermove', move);
  btn.addEventListener('pointerup', () => release(false));
  btn.addEventListener('pointercancel', () => release(true));
  /* the hold lost some other way (the handle hidden, say): put things back, so orbit and picking never stay off */
  btn.addEventListener('lostpointercapture', (e) => {
    if (handleDrag && e.pointerId === handleDrag.id) release(true);
  });
}
/* the part of a press every handle shares: the 3D view's own pick, orbit and deselect never see it, the pointer is
   held, and the camera stays still until let go */
function hold(btn, e, state) {
  e.preventDefault();
  e.stopPropagation();
  btn.setPointerCapture(e.pointerId);
  handleDrag = { id: e.pointerId, btn, ...state };
  controls.enabled = false;
  btn.classList.add('on');
}
/* the selected projector, when its aim dot should show: Orbit or Top view, and no floor tool in use */
function shown() {
  if (!S.sel || S.sel.kind !== 'proj') return null;
  if (camMode !== 'orbit' && camMode !== 'top') return null;
  if (guideTool || measTool || crowdTool || drawTool) return null;
  return S.projectors.find((p) => p.id === S.sel.id) || null;
}
/* where p's picture centre lands: { pt, miss }. Cast again only when the light calculation or the surfaces change */
function centre(p) {
  if (cache.pj === PJ && cache.sf === surfaces && cache.p === p) return cache;
  const q = PJ.find((x) => x.p === p);
  if (!q) return null;
  const d = q.f.clone().addScaledVector(q.r, q.cx).addScaledVector(q.u, q.cy).normalize();
  const ms = rayBegin();
  const hit = castRay(q.L, d, ms);
  rayEnd(ms);
  const far = missAt.get(p.id) || MISS;
  cache = { pj: PJ, sf: surfaces, p, pt: hit ? hit.point.clone() : q.L.clone().addScaledVector(d, far), miss: !hit };
  return cache;
}
/* the aim dot's centre in view pixels, { x, y, r }, or null when it is hidden */
export function aimDotXY() {
  return xy;
}
/* the shown arrows' centres in view pixels, [{ x, y, r }] */
export function arrowsXY() {
  return Object.values(arrows)
    .map((a) => a.xy)
    .filter(Boolean);
}
/* each frame: put the dot on the picture centre, in whole pixels, writing the style only when it changes */
export function placeHandles() {
  if (!dot) return;
  const p = shown();
  placeArrows(p);
  const c = p && centre(p);
  let at = null;
  if (c) {
    const v = c.pt.clone().project(camera);
    if (v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1) {
      const r = view.getBoundingClientRect();
      at = { x: Math.round(((v.x + 1) / 2) * r.width), y: Math.round(((1 - v.y) / 2) * r.height), r: DOT_R };
    }
  }
  /* a held dot stays put while it is off the view, so the drag is never dropped */
  if (!at && handleDrag) return;
  xy = at;
  if (dot.hidden !== !at) dot.hidden = !at;
  if (!at) return;
  if (dot.classList.contains('miss') !== c.miss) dot.classList.toggle('miss', c.miss);
  if (dot._x !== at.x) {
    dot.style.left = at.x + 'px';
    dot._x = at.x;
  }
  if (dot._y !== at.y) {
    dot.style.top = at.y + 'px';
    dot._y = at.y;
  }
}
/* view pixels of a world point, or null when it is off the view */
function toView(v) {
  v.project(camera);
  if (!(v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1)) return null;
  const r = view.getBoundingClientRect();
  return { x: Math.round(((v.x + 1) / 2) * r.width), y: Math.round(((1 - v.y) / 2) * r.height) };
}
/* each arrow sits 0.6 m out from the lens along its own axis. Height shows in Orbit view only (in Top view up and down
   point at the camera); X and Z show in Orbit and Top, their glyph turned to the axis as it looks on screen */
function placeArrows(p) {
  const L = p && lensPos(p),
    at0 = L && toView(L.clone());
  for (const k in arrows) {
    const a = arrows[k],
      d = ARROWS[k].dir;
    const at = p && (k !== 'height' || camMode === 'orbit') ? toView(L.clone().addScaledVector(d, ARROW_OUT)) : null;
    /* zoomed out, 0.6 m is a few pixels: keep each arrow at least MIN_PX from the lens so their targets never overlap */
    const dx = at && at0 ? at.x - at0.x : 0,
      dy = at && at0 ? at.y - at0.y : 0,
      dl = Math.hypot(dx, dy);
    if (dl > 0 && dl < MIN_PX) {
      at.x = Math.round(at0.x + (dx / dl) * MIN_PX);
      at.y = Math.round(at0.y + (dy / dl) * MIN_PX);
    }
    /* a held arrow stays put while it is off the view, so the drag is never dropped */
    if (!at && handleDrag && handleDrag.kind === k) continue;
    a.xy = at && { ...at, r: DOT_R };
    const b = a.btn;
    if (b.hidden !== !at) b.hidden = !at;
    if (!at) continue;
    if (b._x !== at.x) {
      b.style.left = at.x + 'px';
      b._x = at.x;
    }
    if (b._y !== at.y) {
      b.style.top = at.y + 'px';
      b._y = at.y;
    }
    if (k === 'height' || !at0) continue;
    /* the glyph points up and down: turn it to lie along the axis as drawn */
    const deg = Math.round((Math.atan2(at.y - at0.y, at.x - at0.x) * 180) / Math.PI + 90);
    if (b._deg !== deg) {
      b.firstChild.style.transform = `rotate(${deg}deg)`;
      b._deg = deg;
    }
  }
}
function grab(e) {
  if (e.button !== 0 || !e.isPrimary || handleDrag) return;
  const p = shown();
  if (!p) return;
  hold(dot, e, {
    kind: 'aim',
    p,
    yaw: p.yaw,
    pitch: p.pitch,
    target: p.target,
    hint: $('#hint').textContent,
    pt: null,
    key: null,
    far: false,
    moved: false,
    missAt: missAt.get(p.id),
  });
}
/* the lens height the pointer's ray reads off the vertical line through the projector, or null when it can't */
function readHeight(p) {
  return heightOnVertical(ray.ray.origin, ray.ray.direction, p.x, p.z);
}
function grabHeight(e) {
  if (e.button !== 0 || !e.isPrimary || handleDrag) return;
  const p = shown();
  if (!p || camMode !== 'orbit') return;
  setMouse(e);
  const y0 = readHeight(p);
  const { btn, tag } = arrows.height;
  hold(btn, e, { kind: 'height', p, h: p.h, grab: y0 == null ? 0 : lensPos(p).y - y0, moved: false });
  tag.textContent = fmtLen(p.h);
  tag.hidden = false;
}
function moveHeight(e) {
  const h = handleDrag;
  if (!h || h.kind !== 'height' || e.pointerId !== h.id) return;
  setMouse(e);
  const y = readHeight(h.p);
  if (y == null) return;
  const base = baseAt(h.p.x, h.p.z, h.p.lvl),
    top = ceilAt(),
    hi = Number.isFinite(top) ? Math.max(0, top - base - CEIL_GAP) : Infinity;
  const nh = Math.round(Math.min(Math.max(y + h.grab - base, 0), hi) * 1000) / 1000;
  arrows.height.tag.textContent = fmtLen(nh);
  if (nh === h.p.h) return;
  h.p.h = nh;
  h.moved = true;
  setDraft(true);
  dirty.objs = true;
  dirty.compute = true;
}
/* where the pointer reads along the held X or Z arrow's axis (through the lens as it was when grabbed), or null */
function readAxis(L, k) {
  return alongAxis(ray.ray.origin, ray.ray.direction, L, ARROWS[k].dir);
}
function grabAxis(k, e) {
  if (e.button !== 0 || !e.isPrimary || handleDrag) return;
  const p = shown();
  if (!p) return;
  setMouse(e);
  const L = lensPos(p).clone(),
    t0 = readAxis(L, k);
  const { btn, tag } = arrows[k];
  hold(btn, e, { kind: k, p, x: p.x, z: p.z, L, t0: t0 ?? 0, walls: !p.pastWalls && !startsInside(p, 'proj') });
  tag.textContent = `${k.toUpperCase()} ${fmtLen(p[k])}`;
  tag.hidden = false;
}
function moveAxis(e) {
  const h = handleDrag;
  if (!h || (h.kind !== 'x' && h.kind !== 'z') || e.pointerId !== h.id) return;
  setMouse(e);
  const t = readAxis(h.L, h.kind);
  if (t == null) return;
  /* as the body drag: inside the room, a little past the site outdoors or in a model */
  const { W, L } = siteDims(),
    pad = S.mode === 'outdoor' ? 50 : S.mode === 'model' ? 20 : 0;
  const v = h[h.kind] + t - h.t0,
    nx = h.kind === 'x' ? clamp(v, -pad, W + pad) : h.p.x,
    nz = h.kind === 'z' ? clamp(v, -pad, L + pad) : h.p.z;
  const bx = h.p.x,
    bz = h.p.z;
  slideTo(h.p, 'proj', h.walls, nx, nz);
  arrows[h.kind].tag.textContent = `${h.kind.toUpperCase()} ${fmtLen(h.p[h.kind])}`;
  if (h.p.x === bx && h.p.z === bz) return;
  h.moved = true;
  setDraft(true);
  dirty.objs = true;
  dirty.compute = true;
}
/* turn and tilt p so its picture centre lands on the world point pt (with turnOnly, turn it toward pt and keep its
   tilt); true when it can */
function aimAt(p, pt, turnOnly) {
  const q = prep()[S.projectors.indexOf(p)];
  if (!q) return true;
  const o = { cx: q.cx, cy: q.cy, roll: p.roll, pitch: p.pitch, yaw: p.yaw };
  const d = pt.clone().sub(lensPos(p));
  if (turnOnly) {
    p.yaw = turnAngle(d, o).yaw;
    return true;
  }
  const { yaw, pitch, reached } = aimAngles(d, o);
  p.yaw = yaw;
  p.pitch = pitch;
  return reached;
}
/* a point on the pointer's ray when it hits nothing (the sky, say): MISS metres from the lens where the ray passes that
   close, else the ray's nearest point to the lens. The ring is then drawn that far along the beam, under the pointer.
   Not MISS from the camera: in Orbit view the camera is often further than that from everything */
function missPoint({ origin, direction }, L) {
  const w = origin.clone().sub(L),
    b = w.dot(direction),
    disc = b * b - w.lengthSq() + MISS * MISS;
  return origin.clone().addScaledVector(direction, Math.max(0, disc >= 0 ? -b + Math.sqrt(disc) : -b));
}
/* where the pointer's ray meets the floor level under p, or null when it doesn't */
function floorPoint(p) {
  const pt = new THREE.Vector3();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -baseAt(p.x, p.z, p.lvl));
  return ray.ray.intersectPlane(plane, pt);
}
function move(e) {
  const h = handleDrag;
  if (!h || h.kind !== 'aim' || e.pointerId !== h.id) return;
  setMouse(e);
  /* the surfaces facing the camera, as the measure and guide tools see them */
  const hit = castRay(
    ray.ray.origin,
    ray.ray.direction,
    surfaces.filter((s) => !s.isModel).map((s) => s.mesh),
  );
  const L = lensPos(h.p);
  h.pt = hit ? hit.point.clone() : missPoint(ray.ray, L);
  if (!hit) missAt.set(h.p.id, h.pt.distanceTo(L));
  h.key = hit ? hit.key : null;
  h.moved = true;
  /* Top view looks straight down, so up and down can't be shown: the dot only turns the projector, toward the
     pointer's spot on the floor under it, and the tilt stays as it is */
  h.turn = camMode === 'top' ? floorPoint(h.p) || h.pt : null;
  const far = !aimAt(h.p, h.turn || h.pt, !!h.turn);
  if (far !== h.far) {
    h.far = far;
    $('#hint').textContent = far ? FAR : h.hint;
  }
  setDraft(true);
  dirty.objs = true;
  dirty.compute = true;
}
/* let go: keep the new aim (and say what it targets now), or with cancel put the projector back as it was */
function release(cancel) {
  const h = handleDrag;
  if (!h) return;
  handleDrag = null;
  const btn = h.btn;
  if (btn.hasPointerCapture(h.id)) btn.releasePointerCapture(h.id);
  btn.classList.remove('on');
  controls.enabled = camMode === 'orbit' || camMode === 'top';
  setDraft(false);
  if (h.kind !== 'aim') {
    arrows[h.kind].tag.hidden = true;
    const p = h.p;
    if (cancel || !h.moved) {
      if (h.kind === 'height') p.h = h.h;
      else {
        p.x = h.x;
        p.z = h.z;
      }
      dirty.objs = true;
      dirty.compute = true;
      return;
    }
    if (p.autoMount) applyAutoMount(p);
    changed('obj');
    render();
    return;
  }
  if (h.far) $('#hint').textContent = h.hint;
  const p = h.p;
  if (cancel || !h.moved) {
    p.yaw = h.yaw;
    p.pitch = h.pitch;
    p.target = h.target;
    if (h.missAt) missAt.set(p.id, h.missAt);
    else missAt.delete(p.id);
    dirty.objs = true;
    dirty.compute = true;
    return;
  }
  /* the new target first, so auto mounting is checked against it */
  const scr = h.key && h.key.startsWith('scr:') ? S.screens.find((s) => s.id === h.key.slice(4)) : null;
  if (scr) {
    p.target = scr.id;
    if (h.target !== scr.id) toast(`${p.name} now targets ${scr.name}.`);
  } else {
    p.target = 'auto';
    if (h.target !== 'auto') toast(`${p.name} now targets whatever the beam hits.`);
  }
  if (p.autoMount) {
    applyAutoMount(p);
    /* a new mounting can change roll or shift: aim once more from there, with the optics worked out afresh */
    aimAt(p, h.turn || h.pt, !!h.turn);
  }
  changed('obj');
  render();
}
