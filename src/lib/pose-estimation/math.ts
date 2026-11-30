/** Small vector, rotation and linear-algebra helpers for the pose fitter (dependency-free). */

import {
  type Quat,
  type Vec3,
  quatConjugate,
  quatFromAxisAngle,
  quatFromBasis,
  quatMultiply,
  quatNormalize,
  vecCross,
  vecDot,
  vecLength,
} from "@/lib/mannequin/quat";

/** Unit vector, or null when `v` is (nearly) zero or not finite. */
export function unit(v: Readonly<Vec3>, eps = 1e-9): Vec3 | null {
  const l = vecLength(v);
  return l > eps && Number.isFinite(l) ? [v[0] / l, v[1] / l, v[2] / l] : null;
}

/** Component of `v` perpendicular to the unit vector `n`. */
export function perpendicular(v: Readonly<Vec3>, n: Readonly<Vec3>): Vec3 {
  const d = vecDot(v, n);
  return [v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]];
}

/**
 * Rotation that maps direction `a` exactly onto `A` and turns `b` as close as possible to `B`
 * (TRIAD: the second pair only fixes the rotation about `A`). Null when either pair is degenerate.
 */
export function alignPair(
  a: Readonly<Vec3>,
  b: Readonly<Vec3>,
  A: Readonly<Vec3>,
  B: Readonly<Vec3>,
): Quat | null {
  const t1 = unit(a);
  const T1 = unit(A);
  if (!t1 || !T1) return null;
  const t2 = unit(vecCross(t1, b), 1e-6);
  const T2 = unit(vecCross(T1, B), 1e-6);
  if (!t2 || !T2) return null;
  const rest = quatFromBasis(t1, t2, vecCross(t1, t2));
  const target = quatFromBasis(T1, T2, vecCross(T1, T2));
  return quatNormalize(quatMultiply(target, quatConjugate(rest)));
}

/** Shortest rotation that turns direction `a` onto direction `b` (identity when degenerate). */
export function swingBetween(a: Readonly<Vec3>, b: Readonly<Vec3>): Quat {
  const ua = unit(a);
  const ub = unit(b);
  if (!ua || !ub) return [0, 0, 0, 1];
  const d = vecDot(ua, ub);
  if (d > 1 - 1e-12) return [0, 0, 0, 1];
  if (d < -1 + 1e-12) {
    const axis = unit(vecCross(ua, Math.abs(ua[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])) ?? [0, 0, 1];
    return quatFromAxisAngle(axis, Math.PI);
  }
  const c = vecCross(ua, ub);
  return quatNormalize([c[0], c[1], c[2], 1 + d]);
}

/** Rotation about a principal axis, in degrees. */
export function axisRotation(axis: 0 | 1 | 2, degrees: number): Quat {
  const v: Vec3 = [0, 0, 0];
  v[axis] = 1;
  return quatFromAxisAngle(v, (degrees * Math.PI) / 180);
}

/** Geodesic angle between two rotations, in degrees. */
export function rotationAngleDeg(a: Readonly<Quat>, b: Readonly<Quat>): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI;
}

/** Rotation from a rotation vector (axis × angle in radians). */
export function quatFromRotationVector(v: Readonly<Vec3>): Quat {
  const angle = vecLength(v);
  if (!(angle > 1e-15)) return [0, 0, 0, 1];
  return quatFromAxisAngle([v[0] / angle, v[1] / angle, v[2] / angle], angle);
}

/**
 * Solves `A x = b` for a symmetric positive-definite `n × n` matrix (row-major) by Cholesky
 * decomposition. Null when `A` is not positive definite (numerically).
 */
export function choleskySolve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i * n + j];
      for (let k = 0; k < j; k++) sum -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (!(sum > 1e-300)) return null;
        L[i * n + i] = Math.sqrt(sum);
      } else {
        L[i * n + j] = sum / L[j * n + j];
      }
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= L[i * n + k] * y[k];
    y[i] = sum / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k < n; k++) sum -= L[k * n + i] * x[k];
    x[i] = sum / L[i * n + i];
  }
  return x;
}

/** Weighted quantile (`q` in [0, 1]) of `values`; NaN when there is no positive weight. */
export function weightedQuantile(values: readonly number[], weights: readonly number[], q: number): number {
  const items = values
    .map((value, i) => ({ value, weight: weights[i] }))
    .filter((item) => Number.isFinite(item.value) && item.weight > 0)
    .sort((x, y) => x.value - y.value);
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  if (!(total > 0)) return Number.NaN;
  let acc = 0;
  for (const item of items) {
    acc += item.weight;
    if (acc >= q * total) return item.value;
  }
  return items[items.length - 1].value;
}
