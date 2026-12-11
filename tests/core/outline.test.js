import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bounds,
  castPlan,
  clampToShape,
  clipToShape,
  cornersToWalls,
  edges,
  inShape,
  shapeCorners,
  shapeHit,
} from '../../src/core/outline.js';

/* an L: 10 along the front, 4 up, in 6, up 4 more, back 4, closing wall 8 down the left */
const L_WALLS = [{ len: 10 }, { len: 4, ang: 90 }, { len: 6, ang: 90 }, { len: 4, ang: 270 }, { len: 4, ang: 90 }];

test('rectangle from three walls closes with the fourth', () => {
  const { pts, err } = shapeCorners([{ len: 10 }, { len: 14, ang: 90 }, { len: 10, ang: 90 }]);
  assert.equal(err, null);
  assert.deepEqual(pts, [
    [0, 0],
    [10, 0],
    [10, 14],
    [0, 14],
  ]);
});
test('an L-shaped room', () => {
  const { pts, err } = shapeCorners(L_WALLS);
  assert.equal(err, null);
  assert.deepEqual(bounds(pts), { W: 10, L: 8 });
  assert.ok(inShape(pts, 2, 7));
  assert.ok(!inShape(pts, 7, 7));
  assert.ok(inShape(pts, 7, 2));
});
test('walls that cross are refused', () => {
  const r = shapeCorners([{ len: 10 }, { len: 4, ang: 90 }, { len: 14, ang: 270 }, { len: 4, ang: 270 }]);
  assert.equal(r.pts, null);
  assert.match(r.err, /cross/);
});
test('wall normals point into the room', () => {
  const { pts } = shapeCorners(L_WALLS);
  for (const { a, b, n } of edges(pts)) {
    const m = [(a[0] + b[0]) / 2 + n[0] * 0.1, (a[1] + b[1]) / 2 + n[1] * 0.1];
    assert.ok(inShape(pts, m[0], m[1]), `normal of ${a}→${b}`);
  }
});
test('a point outside the L clamps onto its nearest wall', () => {
  const { pts } = shapeCorners(L_WALLS);
  assert.deepEqual(clampToShape(pts, 7, 6), [7, 4]);
  assert.deepEqual(clampToShape(pts, 2, 2), [2, 2]);
});
test('a grid line across the notch is cut to the room', () => {
  const { pts } = shapeCorners(L_WALLS);
  const segs = clipToShape(pts, [0, 6], [10, 6]);
  assert.equal(segs.length, 1);
  assert.deepEqual(
    segs[0].map((p) => p.map((v) => Math.round(v * 1000) / 1000)),
    [
      [0, 6],
      [4, 6],
    ],
  );
});
test('a ray finds the nearest wall', () => {
  const { pts } = shapeCorners(L_WALLS);
  const h = castPlan(pts, 2, 6, 1, 0);
  assert.ok(Math.abs(h.d - 2) < 1e-9);
});
test('a drag stops clr short of a wall, and moving along it is free', () => {
  const { pts } = shapeCorners(L_WALLS);
  const hit = shapeHit(pts, 0.3);
  const t = hit({ x: 2, y: 1, z: 2 }, { x: 12, y: 1, z: 2 });
  assert.ok(Math.abs(2 + 10 * t - 9.7) < 1e-9);
  assert.equal(hit({ x: 2, y: 1, z: 2 }, { x: 3, y: 1, z: 2 }), null);
  assert.equal(hit({ x: 20, y: 1, z: 2 }, { x: 30, y: 1, z: 2 }), null);
});

test('drawn corners become typed walls and back, either way round', () => {
  const { pts } = shapeCorners(L_WALLS);
  assert.deepEqual(cornersToWalls(pts), L_WALLS);
  const cw = [pts[0], ...pts.slice(1).reverse()];
  assert.deepEqual(shapeCorners(cornersToWalls(cw)).pts, pts);
});
test('a drawn room keeps the direction of its first wall', () => {
  const tilted = [
    [0, 0],
    [3, 4],
    [-1, 7],
  ];
  const w = cornersToWalls(tilted);
  assert.equal(w[0].dir, 53.1);
  const { pts } = shapeCorners(w);
  /* same triangle, shifted so its least x and z are 0 */
  assert.deepEqual(
    pts.map(([x, z]) => [Math.round((x - 1) * 100) / 100 + 0, Math.round(z * 100) / 100 + 0]),
    [
      [0, 0],
      [3, 4],
      [-1, 7],
    ],
  );
});
