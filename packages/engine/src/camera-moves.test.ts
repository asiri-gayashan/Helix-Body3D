import { describe, expect, it } from 'vitest';
import {
  ROTATE_STEP_RAD,
  interpolateView,
  panView,
  rotateView,
  zoomView,
  easeOutCubic,
  orbitAngle,
  yawBetween,
  planMove,
  type CameraView,
  type Vec3,
} from './camera-moves.js';

const start: CameraView = { position: [0, 1, 3.4], target: [0, 0.95, 0] };
const dist = (v: CameraView) =>
  Math.hypot(v.position[0] - v.target[0], v.position[1] - v.target[1], v.position[2] - v.target[2]);
const offset = (v: CameraView): Vec3 => [
  v.position[0] - v.target[0],
  v.position[1] - v.target[1],
  v.position[2] - v.target[2],
];
const close = (a: readonly number[], b: readonly number[]) =>
  a.forEach((x, i) => expect(x).toBeCloseTo(b[i] as number, 6));

describe('rotateView', () => {
  it.each(['left', 'right', 'up', 'down'] as const)('keeps the distance when rotating %s', (d) => {
    expect(dist(rotateView(start, d))).toBeCloseTo(dist(start), 9);
  });

  it('keeps the target and does not change the input', () => {
    const copy = structuredClone(start);
    const out = rotateView(start, 'left');
    expect(out.target).toEqual(start.target);
    expect(start).toEqual(copy);
  });

  it('turns by 15 degrees around the vertical axis', () => {
    const out = rotateView({ position: [0, 0, 2], target: [0, 0, 0] }, 'left');
    close(out.position, [2 * Math.sin(ROTATE_STEP_RAD), 0, 2 * Math.cos(ROTATE_STEP_RAD)]);
  });

  it('left then right returns to the start', () => {
    close(rotateView(rotateView(start, 'left'), 'right').position, start.position);
  });

  it('24 steps make a full turn', () => {
    let v = start;
    for (let i = 0; i < 24; i++) v = rotateView(v, 'right');
    close(v.position, start.position);
  });

  it('turns the model left by moving the camera round to +X (theta grows)', () => {
    expect(rotateView(start, 'left').position[0]).toBeGreaterThan(0);
    expect(rotateView(start, 'right').position[0]).toBeLessThan(0);
    expect(rotateView(start, 'up').position[1]).toBeLessThan(start.position[1]);
    expect(rotateView(start, 'down').position[1]).toBeGreaterThan(start.position[1]);
  });

  it('respects the minimum polar angle', () => {
    const polar = (v: CameraView) => Math.acos((v.position[1] - v.target[1]) / dist(v));
    let v = start;
    for (let i = 0; i < 30; i++) v = rotateView(v, 'down', { minPolarAngle: Math.PI / 3 });
    expect(polar(v)).toBeCloseTo(Math.PI / 3, 6);
  });

  it('respects the polar limits and stays off the poles', () => {
    let v = start;
    for (let i = 0; i < 30; i++) v = rotateView(v, 'down');
    expect(v.position[1]).toBeGreaterThan(v.target[1]);
    expect(Math.hypot(v.position[0], v.position[2])).toBeGreaterThan(0);
    let w = start;
    for (let i = 0; i < 30; i++) w = rotateView(w, 'up', { maxPolarAngle: Math.PI / 2 });
    expect(w.position[1]).toBeCloseTo(w.target[1], 6);
  });
});

describe('panView', () => {
  it.each(['left', 'right', 'up', 'down'] as const)('keeps the camera offset (%s)', (d) => {
    const out = panView(start, d, { fovDeg: 35 });
    close(offset(out), offset(start));
  });

  it('moves by 10% of the visible height', () => {
    const out = panView(start, 'up', { fovDeg: 35 });
    const moved = Math.hypot(
      out.target[0] - start.target[0],
      out.target[1] - start.target[1],
      out.target[2] - start.target[2],
    );
    expect(moved).toBeCloseTo(0.1 * 2 * dist(start) * Math.tan((35 * Math.PI) / 360), 9);
  });

  it('moves the model the way the arrow points (all four directions)', () => {
    // Camera looks down -Z from +Z: screen right is +X, screen up is +Y. The model moves the
    // arrow's way, so the camera and its target move the opposite way.
    const t = (d: 'left' | 'right' | 'up' | 'down') => panView(start, d, { fovDeg: 35 }).target;
    expect(t('left')[0]).toBeGreaterThan(start.target[0]);
    expect(t('right')[0]).toBeLessThan(start.target[0]);
    expect(t('up')[1]).toBeLessThan(start.target[1]);
    expect(t('down')[1]).toBeGreaterThan(start.target[1]);
    expect(panView(start, 'right', { fovDeg: 35 }).position[0]).toBeLessThan(start.position[0]);
    expect(panView(start, 'down', { fovDeg: 35 }).position[1]).toBeGreaterThan(start.position[1]);
  });

  it('does not produce NaN looking straight down', () => {
    const top: CameraView = { position: [0, 3, 0], target: [0, 0, 0] };
    const out = panView(top, 'left', { fovDeg: 35 });
    expect(out.position.every(Number.isFinite)).toBe(true);
  });
});

describe('zoomView', () => {
  const limits = { minDistance: 0.15, maxDistance: 8 };

  it('zooms in and out by 1.25', () => {
    expect(dist(zoomView(start, 'in', limits))).toBeCloseTo(dist(start) / 1.25, 9);
    expect(dist(zoomView(start, 'out', limits))).toBeCloseTo(dist(start) * 1.25, 9);
  });

  it('keeps the direction and target', () => {
    const out = zoomView(start, 'in', limits);
    expect(out.target).toEqual(start.target);
    const a = offset(start);
    const b = offset(out);
    expect(b[0] * a[2] - b[2] * a[0]).toBeCloseTo(0, 9);
  });

  it('clamps to the minimum and maximum distance', () => {
    let v = start;
    for (let i = 0; i < 50; i++) v = zoomView(v, 'in', limits);
    expect(dist(v)).toBeCloseTo(0.15, 9);
    for (let i = 0; i < 50; i++) v = zoomView(v, 'out', limits);
    expect(dist(v)).toBeCloseTo(8, 9);
  });
});

describe('interpolateView', () => {
  it('returns the ends exactly (reset restores the start view)', () => {
    let moved = start;
    moved = rotateView(moved, 'left');
    moved = panView(moved, 'up', { fovDeg: 35 });
    moved = zoomView(moved, 'in', { minDistance: 0.15, maxDistance: 8 });
    expect(interpolateView(moved, start, 1)).toEqual(start);
    expect(interpolateView(moved, start, 0)).toEqual(moved);
  });

  it('keeps the distance constant while orbiting', () => {
    const to = rotateView(start, 'left');
    for (const t of [0.25, 0.5, 0.75]) {
      expect(dist(interpolateView(start, to, t))).toBeCloseTo(dist(start), 9);
    }
  });

  it('takes the short way round the +-180 degree seam', () => {
    const a: CameraView = {
      position: [Math.sin(3.1) * 2, 0, Math.cos(3.1) * 2],
      target: [0, 0, 0],
    };
    const b = rotateView(a, 'left'); // 3.1 + 15 degrees, which wraps round to about -3.0
    const mid = interpolateView(a, b, 0.5);
    const theta = Math.atan2(mid.position[0], mid.position[2]);
    const expected = 3.1 + ROTATE_STEP_RAD / 2;
    // The long way round would land near 0 instead of near 3.2 (= -3.1 rad on the circle).
    expect(Math.cos(theta)).toBeCloseTo(Math.cos(expected), 9);
    expect(Math.sin(theta)).toBeCloseTo(Math.sin(expected), 9);
  });

  it('easeOutCubic runs 0 to 1 and starts fast', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
  });
});

describe('planMove', () => {
  const rot = (d: 'left' | 'right') => (base: CameraView) => rotateView(base, d);

  it('starts from the screen and builds on the running move', () => {
    const first = planMove(start, null, rot('left'))!;
    const second = planMove(start, first.to, rot('left'), { capOrbit: true })!;
    expect(second.from).toEqual(start);
    expect(orbitAngle(start, second.to)).toBeCloseTo(2 * ROTATE_STEP_RAD, 2);
  });

  it('ignores rotations that would queue more than 90 degrees ahead', () => {
    let pending: CameraView | null = null;
    let accepted = 0;
    for (let i = 0; i < 13; i++) {
      const plan = planMove(start, pending, rot('left'), { capOrbit: true });
      if (plan) {
        pending = plan.to;
        accepted++;
      }
    }
    expect(accepted).toBe(6); // 6 x 15 = 90 degrees, the rest are dropped
    expect(orbitAngle(start, pending!)).toBeCloseTo(Math.PI / 2, 2);
  });

  it('still allows turning back while a long move is queued', () => {
    let pending: CameraView | null = null;
    for (let i = 0; i < 6; i++)
      pending = planMove(start, pending, rot('left'), { capOrbit: true })!.to;
    const back = planMove(start, pending, rot('right'), { capOrbit: true });
    expect(back).not.toBeNull();
  });

  it('does not cap moves that are not capped (reset, zoom)', () => {
    const far = rotateView(rotateView(rotateView(start, 'up'), 'up'), 'left');
    expect(planMove(start, far, () => start)).not.toBeNull();
  });

  it('caps queued yaw at 90 degrees even right next to a pole', () => {
    // Almost straight above the target: the angle in space hardly changes while yawing.
    const nearPole: CameraView = { position: [0, 3, 0.15], target: [0, 0, 0] };
    let pending: CameraView | null = null;
    let accepted = 0;
    for (let i = 0; i < 13; i++) {
      const plan = planMove(nearPole, pending, rot('left'), { capOrbit: true });
      if (plan) {
        pending = plan.to;
        accepted++;
      }
    }
    expect(accepted).toBe(6);
    expect(yawBetween(nearPole, pending!)).toBeCloseTo(Math.PI / 2, 6);
  });

  it('still lets a rotation back through while the queue is further ahead than the cap', () => {
    // A queue that is already 120 degrees ahead (built without the cap, like a reset would).
    let far = start;
    for (let i = 0; i < 8; i++) far = rotateView(far, 'left');
    const back = planMove(start, far, rot('right'), { capOrbit: true });
    expect(back).not.toBeNull();
    const more = planMove(start, far, rot('left'), { capOrbit: true });
    expect(more).toBeNull();
  });
});
