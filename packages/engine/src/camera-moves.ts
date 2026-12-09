/**
 * Pure camera maths for the on-screen view controls and keyboard shortcuts.
 *
 * Everything here works on plain number tuples (no three.js), so it is easy to unit test and
 * adds almost nothing to the bundle. The viewer applies the result to the real camera.
 *
 * Direction convention: the model moves the way the arrow points, like dragging it with a
 * finger. "Rotate left" turns the front of the body to the viewer's left; "pan up" moves the
 * body up the screen.
 */

export type Vec3 = [number, number, number];

/** A camera pose: where the camera is and what it looks at. */
export interface CameraView {
  position: Vec3;
  target: Vec3;
}

export type Direction = 'left' | 'right' | 'up' | 'down';
export type ZoomDirection = 'in' | 'out';

export const ROTATE_STEP_RAD = (15 * Math.PI) / 180;
export const PAN_FRACTION = 0.1;
export const ZOOM_FACTOR = 1.25;
/** Keeps the camera off the exact poles, where "right" is undefined. */
const POLE_MARGIN = 1e-4;

export const cloneView = (view: CameraView): CameraView => ({
  position: [...view.position],
  target: [...view.target],
});

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec3, fallback: Vec3): Vec3 => {
  const len = length(a);
  return len < 1e-9 ? fallback : scale(a, 1 / len);
};

interface Spherical {
  radius: number;
  /** Angle around the vertical axis, measured from +Z. */
  theta: number;
  /** Angle down from straight up (0 = above, PI = below). */
  phi: number;
}

function toSpherical(offset: Vec3): Spherical {
  const radius = length(offset);
  if (radius === 0) return { radius: 0, theta: 0, phi: Math.PI / 2 };
  return {
    radius,
    theta: Math.atan2(offset[0], offset[2]),
    phi: Math.acos(Math.min(1, Math.max(-1, offset[1] / radius))),
  };
}

function fromSpherical({ radius, theta, phi }: Spherical): Vec3 {
  const sinPhi = Math.sin(phi);
  return [
    radius * sinPhi * Math.sin(theta),
    radius * Math.cos(phi),
    radius * sinPhi * Math.cos(theta),
  ];
}

export interface RotateOptions {
  /** Step in radians. Default 15 degrees. */
  step?: number;
  /** OrbitControls polar limits, so the arrows never go past what dragging allows. */
  minPolarAngle?: number;
  maxPolarAngle?: number;
}

/** Orbits the camera around its target. The distance to the target does not change. */
export function rotateView(
  view: CameraView,
  direction: Direction,
  options: RotateOptions = {},
): CameraView {
  const step = options.step ?? ROTATE_STEP_RAD;
  const minPhi = Math.max(options.minPolarAngle ?? 0, POLE_MARGIN);
  const maxPhi = Math.min(options.maxPolarAngle ?? Math.PI, Math.PI - POLE_MARGIN);
  const s = toSpherical(sub(view.position, view.target));
  // Dragging the model left/up moves the camera round to the right/down, like OrbitControls.
  if (direction === 'left') s.theta += step;
  else if (direction === 'right') s.theta -= step;
  else if (direction === 'up') s.phi += step;
  else s.phi -= step;
  s.phi = Math.min(maxPhi, Math.max(minPhi, s.phi));
  return { position: add(view.target, fromSpherical(s)), target: [...view.target] };
}

export interface PanOptions {
  /** Vertical field of view in degrees. */
  fovDeg: number;
  /** Fraction of the visible height at the target distance. Default 10%. */
  fraction?: number;
}

/** Slides camera and target together along the screen axes. The camera offset is unchanged. */
export function panView(view: CameraView, direction: Direction, options: PanOptions): CameraView {
  const forward = normalize(sub(view.target, view.position), [0, 0, -1]);
  const right = normalize(cross(forward, [0, 1, 0]), [1, 0, 0]);
  const up = cross(right, forward);
  const distance = length(sub(view.target, view.position));
  const visibleHeight = 2 * distance * Math.tan((options.fovDeg * Math.PI) / 360);
  const amount = visibleHeight * (options.fraction ?? PAN_FRACTION);
  // The model moves the way the arrow points, so the camera moves the opposite way.
  const axis =
    direction === 'left'
      ? scale(right, amount)
      : direction === 'right'
        ? scale(right, -amount)
        : direction === 'up'
          ? scale(up, -amount)
          : scale(up, amount);
  return { position: add(view.position, axis), target: add(view.target, axis) };
}

export interface ZoomOptions {
  minDistance: number;
  maxDistance: number;
  /** Default 1.25. */
  factor?: number;
}

/** Moves the camera toward or away from its target, within the distance limits. */
export function zoomView(
  view: CameraView,
  direction: ZoomDirection,
  options: ZoomOptions,
): CameraView {
  const factor = options.factor ?? ZOOM_FACTOR;
  const offset = sub(view.position, view.target);
  const distance = length(offset);
  const wanted = direction === 'in' ? distance / factor : distance * factor;
  const next = Math.min(options.maxDistance, Math.max(options.minDistance, wanted));
  const position =
    distance === 0 ? [...view.position] : add(view.target, scale(offset, next / distance));
  return { position: position as Vec3, target: [...view.target] };
}

/** Starts fast and settles gently, which feels responsive for a key press. */
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Blends two views. The target moves in a straight line; the camera swings round it
 * (angles and distance are blended, not the positions), so an orbit keeps a constant
 * distance instead of cutting through the model. `t` = 0 gives `from`, 1 gives `to` exactly.
 */
export function interpolateView(from: CameraView, to: CameraView, t: number): CameraView {
  if (t <= 0) return cloneView(from);
  if (t >= 1) return cloneView(to);
  const a = toSpherical(sub(from.position, from.target));
  const b = toSpherical(sub(to.position, to.target));
  const target = add(from.target, scale(sub(to.target, from.target), t));
  const offset = fromSpherical({
    radius: a.radius + (b.radius - a.radius) * t,
    theta: a.theta + wrapAngle(b.theta - a.theta) * t,
    phi: a.phi + (b.phi - a.phi) * t,
  });
  return { position: add(target, offset), target };
}

/** Most orbit a held key may queue ahead of what is on screen (stops overshoot after release). */
export const MAX_PENDING_ORBIT_RAD = Math.PI / 2;

/** Angle between the directions the two cameras look from, in radians. */
export function orbitAngle(a: CameraView, b: CameraView): number {
  const u = sub(a.position, a.target);
  const v = sub(b.position, b.target);
  const lu = length(u);
  const lv = length(v);
  if (lu === 0 || lv === 0) return 0;
  const dot = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv);
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

/** Turn around the vertical axis from `a` to `b`, in radians, taking the short way (-PI..PI). */
export function yawBetween(a: CameraView, b: CameraView): number {
  const u = sub(a.position, a.target);
  const v = sub(b.position, b.target);
  return wrapAngle(Math.atan2(v[0], v[2]) - Math.atan2(u[0], u[2]));
}

export interface PlannedMove {
  from: CameraView;
  to: CameraView;
}

/**
 * Decides where a new move starts and ends. It starts from what is on screen (`current`) so
 * nothing jumps, but is built from where the running move is heading (`pending`), so a held key
 * adds up. Returns null when a rotation would queue more than `maxPendingRad` ahead of the screen.
 * (Without that cap, a long queue could turn past 180 degrees and the animation would
 * take the short way round, i.e. backwards.)
 */
export function planMove(
  current: CameraView,
  pending: CameraView | null,
  next: (base: CameraView) => CameraView,
  options: { capOrbit?: boolean; maxPendingRad?: number } = {},
): PlannedMove | null {
  const base = pending ?? current;
  const to = next(base);
  if (options.capOrbit && pending) {
    const limit = options.maxPendingRad ?? MAX_PENDING_ORBIT_RAD;
    // Two measures: the angle in space, and the turn around the vertical axis. Near a pole the
    // first barely changes while the camera spins fast around the axis, so the second is needed.
    const further =
      (orbitAngle(current, to) > limit && orbitAngle(current, to) > orbitAngle(current, base)) ||
      (Math.abs(yawBetween(current, to)) > limit &&
        Math.abs(yawBetween(current, to)) > Math.abs(yawBetween(current, base)));
    if (further) return null;
  }
  return { from: cloneView(current), to };
}
