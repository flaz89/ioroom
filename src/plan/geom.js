/*
* 2D vector helpers of the floor plan model (points are [x, z] in meters). Internal: planModel.js re-exports only polygonArea and pointInPolygon.
*/

export const JOIN_EPSILON = 1e-4; // meters: end points closer than this are the same corner

export const sub = (p, q) => [p[0] - q[0], p[1] - q[1]];
export const add = (p, q) => [p[0] + q[0], p[1] + q[1]];
export const scale = (p, s) => [p[0] * s, p[1] * s];
export const cross = (p, q) => p[0] * q[1] - p[1] * q[0];
export const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < JOIN_EPSILON;

// Where the lines p + s·u and q + t·v cross (null if parallel)
export function intersect(p, u, q, v) {
    const den = cross(u, v);
    if (Math.abs(den) < 1e-9) return null;
    return add(p, scale(u, cross(sub(q, p), v) / den));
}

// +90° rotation in the plan's angle convention (atan2(z, x)); used to tell a wall's left / right faces
export const rot = (u) => [-u[1], u[0]];
export const dotp = (p, q) => p[0] * q[0] + p[1] * q[1];

// Area of a polygon [[x, z], ...] (m², shoelace)
export function polygonArea(points) {
    let sum = 0;
    points.forEach((p, i) => { sum += cross(p, points[(i + 1) % points.length]); });
    return Math.abs(sum) / 2;
}

// Is point p inside polygon (ray casting)?
export function pointInPolygon(p, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, zi] = polygon[i], [xj, zj] = polygon[j];
        if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
}

// True when the open segments p1-p2 and q1-q2 properly cross (touching at an end does not count)
export function segmentsCross(p1, p2, q1, q2) {
    const d1 = cross(sub(p2, p1), sub(q1, p1)), d2 = cross(sub(p2, p1), sub(q2, p1));
    const d3 = cross(sub(q2, q1), sub(p1, q1)), d4 = cross(sub(q2, q1), sub(p2, q1));
    return d1 * d2 < -1e-12 && d3 * d4 < -1e-12;
}
