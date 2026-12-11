// The Draw room tool: in Top view, click each corner of the room on the floor plan, then click the first corner again
// (or press Enter) to close it. Corners snap to a grid and each wall to 15° steps (Alt for none). The result is the
// same typed wall list as Venue → Room → Walls, so every length and angle can be fine-tuned there afterwards.
import { FT } from '../core/units.js';
import { area, cornersToWalls, shapeCorners } from '../core/outline.js';
import { V } from '../scene/geometry.js';
import { TC, renderer } from '../scene/three.js';
import { fmtLen } from '../state/bound.js';
import { S, camera, tab } from '../state/live.js';
import { camMode, ray, setCam, setMouse } from './camera.js';
import { $, VIEW_HINT, toast } from './dom.js';
import { guideTool, setGuideTool } from './guides.js';
import { typing } from './loop.js';
import { measTool, setMeasTool } from './measure.js';
import { changed, render, setTab } from './panel.js';
import { crowdTool, setCrowdTool } from './panels/crowds.js';
import { syncRoom } from './panels/venue.js';

const HINT =
  'Draw room: click each corner in turn · click the first corner or press Enter to close · Backspace undoes a corner · Alt: no snapping · Esc to stop';
/* within this many pixels of the first corner, a click closes the room */
const CLOSE_PX = 14;
/* the floor lines are drawn this far above it, so they show over the floor's own colour */
const LIFT = 0.02;

export let drawTool = false;
/* the corners clicked so far [[x, z], ...], where the pointer would put the next one, and the press it came from */
let pts = [],
  hover = null,
  down = null;

/* runs where this section ran before, in start-up order (called from main.js) */
export function initRoomDraw() {
  window.addEventListener('keydown', (e) => {
    if (!drawTool || typing(e)) return;
    if (e.key === 'Escape') {
      if (pts.length) pts = [];
      else setDrawTool(false);
    } else if (e.key === 'Backspace') pts.pop();
    else if (e.key === 'Enter') finish();
    else return;
    e.preventDefault();
  });
}
export function setDrawTool(on) {
  drawTool = on;
  pts = [];
  hover = null;
  if (on) {
    if (measTool) setMeasTool(false);
    if (guideTool) setGuideTool(false);
    if (crowdTool) setCrowdTool(null);
    if (camMode !== 'top') setCam('top');
  }
  renderer.domElement.style.cursor = on ? 'crosshair' : '';
  $('#hint').textContent = on ? HINT : VIEW_HINT;
  const b = $('#drawRoomBtn');
  if (b) {
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.textContent = on ? 'Stop drawing' : 'Draw the room on the plan';
  }
}
/* the grid corners snap to: 10 cm, or 3 inches */
const step = () => (S.units === 'm' ? 0.1 : 0.25 / FT);
const snap = (v) => Math.round(v / step()) * step();
/* where a click would put the next corner: on the first corner when close enough to close the room, else on the
   grid (the first corner) or at a grid length and a 15° step from the last corner */
function pick(e) {
  setMouse(e);
  const p = V();
  if (!ray.ray.intersectPlane(new THREE.Plane(V(0, 1, 0), 0), p)) return null;
  if (pts.length >= 3) {
    const r = renderer.domElement.getBoundingClientRect(),
      v = V(pts[0][0], 0, pts[0][1]).project(camera);
    const d = Math.hypot(
      ((v.x + 1) / 2) * r.width - (e.clientX - r.left),
      ((1 - v.y) / 2) * r.height - (e.clientY - r.top),
    );
    if (d < CLOSE_PX) return { at: pts[0], close: true };
  }
  if (e.altKey) return { at: [p.x, p.z] };
  const last = pts[pts.length - 1];
  if (!last) return { at: [snap(p.x), snap(p.z)] };
  const a = Math.round(Math.atan2(p.z - last[1], p.x - last[0]) / (Math.PI / 12)) * (Math.PI / 12),
    l = snap(Math.hypot(p.x - last[0], p.z - last[1]));
  return { at: [last[0] + l * Math.cos(a), last[1] + l * Math.sin(a)] };
}
/* a click (not a drag, which still pans) places a corner, or closes the room on the first one */
export function drawDown(e) {
  down = { x: e.clientX, y: e.clientY };
}
export function drawUp(e) {
  if (!drawTool || !down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5;
  down = null;
  if (moved) return;
  const h = pick(e);
  if (!h) return;
  if (h.close) {
    finish();
    return;
  }
  const last = pts[pts.length - 1];
  if (last && Math.hypot(h.at[0] - last[0], h.at[1] - last[1]) < 0.05) return;
  pts.push(h.at);
}
export function drawMove(e) {
  if (!drawTool || e.buttons) return;
  hover = pick(e);
}
/* every object, guide, crowd and measured point moves with the room, so the drawn room stays where it was drawn
   (a room's least corner is always at X = 0, Z = 0) */
function shiftPlan(dx, dz) {
  for (const a of [S.projectors, S.screens, S.people, S.risers, S.guides])
    for (const o of a || []) {
      o.x = +(o.x + dx).toFixed(4);
      o.z = +(o.z + dz).toFixed(4);
    }
  for (const c of S.crowds || []) {
    c.cx = +(c.cx + dx).toFixed(4);
    c.cz = +(c.cz + dz).toFixed(4);
  }
  for (const m of S.measures || [])
    for (const e of [m.a, m.b])
      if (e.k === 'pt') {
        e.x = +(e.x + dx).toFixed(4);
        e.z = +(e.z + dz).toFixed(4);
      }
}
function finish() {
  if (pts.length < 3) {
    toast('Click at least three corners to make a room.');
    return;
  }
  if (Math.abs(area(pts)) < 1) {
    toast('That room is less than 1 m² of floor: keep clicking corners.');
    return;
  }
  const walls = cornersToWalls(pts),
    r = shapeCorners(walls);
  if (!r.pts) {
    /* keep the corners, so the last one can be taken back with Backspace */
    toast(r.err);
    return;
  }
  shiftPlan(-Math.min(...pts.map((p) => p[0])), -Math.min(...pts.map((p) => p[1])));
  S.mode = 'indoor';
  S.room.shape = walls;
  syncRoom();
  setDrawTool(false);
  changed('surf');
  if (tab !== 'venue') setTab('venue');
  else render();
  toast(`Room drawn with ${walls.length + 1} walls. Fine-tune each length and corner in Venue → Room.`);
}
/* lines for updateDistances: the walls drawn so far, the one being drawn, and the wall that would close the room */
export function drawSegs(seg) {
  if (!drawTool) return;
  const ac = TC['--accent'],
    ed = TC['--edge'],
    P = (q) => V(q[0], LIFT, q[1]);
  pts.forEach((q, i) => i && seg(P(pts[i - 1]), P(q), ac));
  const h = hover && hover.at;
  if (h && pts.length) seg(P(pts[pts.length - 1]), P(h), ac);
  if (h && pts.length >= 2 && !hover.close) seg(P(h), P(pts[0]), ed);
  /* a cross where the next corner goes */
  if (h) {
    const k = 0.15;
    seg(P([h[0] - k, h[1]]), P([h[0] + k, h[1]]), ac);
    seg(P([h[0], h[1] - k]), P([h[0], h[1] + k]), ac);
  }
}
/* the length of the wall being drawn, beside it */
export function drawLabels(items) {
  if (!drawTool || !hover || !pts.length) return;
  const a = pts[pts.length - 1],
    b = hover.at,
    l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (l < 0.01) return;
  items.push({
    id: 'rd:live',
    dist: true,
    cls: 'mtag',
    pos: V((a[0] + b[0]) / 2, LIFT, (a[1] + b[1]) / 2),
    h: `<span class="mv">${hover.close ? 'close · ' : ''}${fmtLen(l)}</span>`,
  });
}
