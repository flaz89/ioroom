/*
* Floors and ceilings as AREAS of the floor plan (polygons drawn with the same tool), closed wall loops, room detection (roomAt, fillRoom).
*/
import { JOIN_EPSILON, sub, add, scale, cross, same, intersect, rot, dotp, polygonArea, pointInPolygon, segmentsCross } from './geom.js';
import { wallFrame, faceOffsets, wallFootprint } from './walls.js';

// ---------------------------------------------------------------------------------------------------
// FLOORS FROM WALLS: every closed perimeter of walls gets a floor (polygon on the walls' drawn lines).
// ---------------------------------------------------------------------------------------------------

const pointKey = (p) => `${Math.round(p[0] / JOIN_EPSILON)}|${Math.round(p[1] / JOIN_EPSILON)}`;
const signedArea = (points) => points.reduce((sum, p, i) => sum + cross(p, points[(i + 1) % points.length]), 0) / 2;

// Removes back-and-forth spikes (a wall sticking into a room is walked out and back): ... u v u ... -> ... u ...
function removeSpikes(points) {
    const result = [...points];
    let changed = true;
    while (changed && result.length > 2) {
        changed = false;
        for (let i = 0; i < result.length; i++) {
            const previous = result[(i - 1 + result.length) % result.length];
            const next = result[(i + 1) % result.length];
            if (pointKey(previous) === pointKey(next)) {
                // drop the spike tip and its duplicate return point
                const indices = [i, (i + 1) % result.length].sort((x, y) => y - x);
                indices.forEach((index) => result.splice(index, 1));
                changed = true;
                break;
            }
        }
    }
    return result;
}

/*
* Closed loops (bounded faces) of the wall graph: the walls are edges between their end points (corners,
* plus T-joints where a wall ends on another one);
* each face is walked by always turning to the next edge around the corner (planar face tracing). The
* unbounded outer face of each group of walls has the opposite orientation and is dropped, as are faces
* with no area (open chains, like a U). Returns polygons [[x, z], ...] (positive signed area).
*/
export function closedLoops(walls) {
    const points = new Map();     // key -> [x, z]
    const neighbors = new Map();  // key -> Set of keys
    const link = (p, q) => {
        const kp = pointKey(p), kq = pointKey(q);
        if (kp === kq) return;
        points.set(kp, p); points.set(kq, q);
        if (!neighbors.has(kp)) neighbors.set(kp, new Set());
        if (!neighbors.has(kq)) neighbors.set(kq, new Set());
        neighbors.get(kp).add(kq); neighbors.get(kq).add(kp);
    };
    // T-joints: a wall ending ON another wall (not at its ends) splits that edge in the graph there, so the
    // two rooms on its sides are separate loops (the walls themselves are not modified). "On" = anywhere
    // within the other wall's thickness (on its drawn line, on either face or between them): the end is
    // projected onto that wall's line. A partition drawn up to the far face of a wall, or traced on a CAD
    // drawing, still closes its rooms.
    // An end lying within the END of another wall's footprint (a doorway that butts on a corner wall right where
    // that wall ends) attaches to that wall's end point, so the corner closes the loop there too.
    const attach = (p, owner) => {
        for (const wall of walls) {
            if (wall === owner) continue;
            const { dir, normal, length } = wallFrame(wall);
            const rel = sub(p, wall.a);
            const t = dotp(rel, dir);
            if (t < -JOIN_EPSILON || t > length + JOIN_EPSILON) continue;
            const across = dotp(rel, normal);
            const { inner, outer } = faceOffsets(wall);
            if (across < Math.min(inner, outer) - JOIN_EPSILON || across > Math.max(inner, outer) + JOIN_EPSILON) continue;
            if (t <= JOIN_EPSILON) return wall.a;
            if (t >= length - JOIN_EPSILON) return wall.b;
            return add(wall.a, scale(dir, t));
        }
        return p;
    };
    const attached = new Map(walls.map((wall) => [wall, [attach(wall.a, wall), attach(wall.b, wall)]]));
    const ends = [...attached.values()].flat();
    walls.forEach((wall) => {
        const { dir, length } = wallFrame(wall);
        const stops = ends
            .map((p) => ({ p, t: (p[0] - wall.a[0]) * dir[0] + (p[1] - wall.a[1]) * dir[1] }))
            .filter(({ p, t }) => t > JOIN_EPSILON && t < length - JOIN_EPSILON
                && Math.abs((p[0] - wall.a[0]) * dir[1] - (p[1] - wall.a[1]) * dir[0]) < JOIN_EPSILON)
            .sort((s1, s2) => s1.t - s2.t)
            .map(({ p }) => p);
        const [a, b] = attached.get(wall);
        [a, ...stops, b].forEach((point, i, chain) => { if (i > 0) link(chain[i - 1], point); });
    });

    // neighbors of each corner sorted by direction angle
    const sorted = new Map();
    for (const [key, set] of neighbors) {
        const origin = points.get(key);
        sorted.set(key, [...set].sort((k1, k2) => {
            const p1 = points.get(k1), p2 = points.get(k2);
            return Math.atan2(p1[1] - origin[1], p1[0] - origin[0]) - Math.atan2(p2[1] - origin[1], p2[0] - origin[0]);
        }));
    }

    const visited = new Set(); // half-edges "u>v"
    const loops = [];
    for (const [u, list] of sorted) {
        for (const v of list) {
            if (visited.has(`${u}>${v}`)) continue;
            const face = [];
            let from = u, to = v;
            while (!visited.has(`${from}>${to}`)) {
                visited.add(`${from}>${to}`);
                face.push(points.get(from));
                const around = sorted.get(to);
                const back = around.indexOf(from);
                const next = around[(back - 1 + around.length) % around.length]; // next edge around the corner
                from = to;
                to = next;
            }
            const polygon = removeSpikes(face);
            if (polygon.length >= 3 && signedArea(polygon) > 1e-6) loops.push(polygon);
        }
    }
    return loops;
}

// The wall whose drawn line holds the segment p-q (a loop edge; with T-joints an edge can be part of a wall).
// The line may run past the wall's ends by up to a wall thickness: an end attached to another wall's line
// (closedLoops) is projected there from within that wall's thickness.
function wallOnSegment(walls, p, q) {
    const slack = Math.max(0, ...walls.map((wall) => wall.thickness)) + JOIN_EPSILON;
    return walls.find((wall) => {
        const { dir, length } = wallFrame(wall);
        const along = (r) => (r[0] - wall.a[0]) * dir[0] + (r[1] - wall.a[1]) * dir[1];
        const off = (r) => Math.abs((r[0] - wall.a[0]) * dir[1] - (r[1] - wall.a[1]) * dir[0]);
        const within = (r) => off(r) < JOIN_EPSILON && along(r) > -slack && along(r) < length + slack;
        return within(p) && within(q);
    });
}

/*
* CLEAR floor area of a room: the loop (walls' drawn lines) with each edge moved onto the face of its wall
* that looks into the room (a partition sticking into this room takes its thickness off; a centered wall
* half of it; a wall whose thickness is outside, nothing). The corners are where consecutive moved edges
* meet. The floor is then exactly the room's inner surface (bill of quantities: real m²).
*/
export function roomPolygon(loop, walls) {
    const lines = loop.map((p, i) => {
        const q = loop[(i + 1) % loop.length];
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const d = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
        let inward = rot(d);
        const middle = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        if (!pointInPolygon(add(middle, scale(inward, 1e-3)), loop)) inward = scale(inward, -1);
        const wall = wallOnSegment(walls, p, q);
        let shift = 0;
        if (wall) {
            const sign = dotp(inward, wallFrame(wall).normal) > 0 ? 1 : -1;
            const { inner, outer } = faceOffsets(wall);
            shift = Math.max(inner * sign, outer * sign, 0); // distance from the line to the room-side face
        }
        return { p: add(p, scale(inward, shift)), d };
    });
    return lines.map((line, i) => {
        const previous = lines[(i - 1 + lines.length) % lines.length];
        return intersect(previous.p, previous.d, line.p, line.d) ?? line.p;
    });
}

export const newFloorId = () => `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
export const MIN_FLOOR_AREA = 0.01; // m²: a drawn floor smaller than this is refused

/*
* The points of a valid floor polygon (`points`: [x, z], either winding), consecutive duplicates dropped,
* or null when it is not one: fewer than 3 points, area under MIN_FLOOR_AREA, or edges crossing each other.
*/
export function floorPolygon(points) {
    const clean = points.filter((p, i) => !same(p, points[(i + 1) % points.length])).map((p) => [p[0], p[1]]);
    if (clean.length < 3 || polygonArea(clean) < MIN_FLOOR_AREA) return null;
    const n = clean.length;
    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            if (j === i + 1 || (i === 0 && j === n - 1)) continue; // neighbouring edges share an end
            if (segmentsCross(clean[i], clean[(i + 1) % n], clean[j], clean[(j + 1) % n])) return null;
        }
    }
    return clean;
}

// The level with a new DRAWN floor (floor tool) from the closed polygon `points` (drawing order), or null
// when it is not a valid floor (floorPolygon)
export function addFloor(level, points, id = undefined, key = 'floors') {
    id ??= key === 'ceilings' ? newCeilingId() : newFloorId();
    const clean = floorPolygon(points);
    return clean && { ...level, [key]: [...(level[key] ?? []), { id, points: clean }] };
}

// The level with vertex `index` of floor `floorId` moved to `to` (floor tool, vertex drag); null when the
// result is not a valid floor (floorPolygon: e.g. edges crossing). A vertex dropped on a neighbour merges.
export function moveFloorVertex(level, floorId, index, to, key = 'floors') {
    const areas = level[key] ?? [];
    const floor = areas.find((item) => item.id === floorId);
    const clean = floor && floorPolygon(floor.points.map((p, i) => (i === index ? to : p)));
    return clean && { ...level, [key]: areas.map((item) => (item.id === floorId ? { ...item, points: clean } : item)) };
}

/*
* FLOOR ELEVATION: floor.elevation (meters, default 0) = the floor's top above the level's walking height
* (e.g. a raised zone at +0.30). Walls and openings still start at the level's 0 (doors stay at 0 for now).
*/
export const FLOOR_ELEVATION_LIMITS = { min: -2, max: 5 };
export const floorElevation = (floor) => floor.elevation ?? 0;

// The level with floor `floorId` at `elevation` (0 drops the field), or null when out of FLOOR_ELEVATION_LIMITS
export function setFloorElevation(level, floorId, elevation) {
    const { min, max } = FLOOR_ELEVATION_LIMITS;
    if (!(elevation >= min && elevation <= max)) return null; // also rejects NaN
    return {
        ...level,
        floors: level.floors.map((floor) => {
            if (floor.id !== floorId) return floor;
            const { elevation: _old, ...rest } = floor;
            return Math.abs(elevation) < 1e-9 ? rest : { ...rest, elevation };
        })
    };
}

// The level without floor `floorId`
export const removeFloor = (level, floorId, key = 'floors') => ({ ...level, [key]: (level[key] ?? []).filter((floor) => floor.id !== floorId) });

// The floor under `point` (the smallest one, if they overlap), or null
export function floorAt(level, point, key = 'floors') {
    const hits = (level[key] ?? []).filter((floor) => pointInPolygon(point, floor.points));
    return hits.reduce((best, floor) => (best == null || polygonArea(floor.points) < polygonArea(best.points) ? floor : best), null);
}

/*
* FILL A ROOM (floor tool, double click inside a room): the level with a new floor covering the clear area
* around `point` (roomAt: bounded by the walls' footprints). Returns null when the point is not enclosed
* (or is inside a wall), or when a floor already covers it (no double floors in the bill of quantities).
*/
export function fillRoom(level, point, id = undefined, key = 'floors') {
    if ((level[key] ?? []).some((floor) => pointInPolygon(point, floor.points))) return null;
    const room = roomAt(level.walls, point);
    return room && addFloor(level, room, id, key);
}
export const newCeilingId = () => `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const ROOM_GAP = 0.03;    // meters: free wall ends are run on by this much, closing hairline gaps between walls
const ROOM_GRID = 1e-6;   // meters: arrangement vertices closer than this are one

/*
* The CLEAR AREA around `point`: the smallest region enclosed by the walls' FOOTPRINTS (wallFootprint: mitered
* corners, T joints on faces) that holds it, as a polygon [[x, z], ...] (collinear points dropped), or null.
* Robust to walls that only touch or overlap (traced, merged, drawn up to a face: no shared corner needed):
* every footprint edge is cut where it meets the others (a planar ARRANGEMENT) and the faces of that planar
* graph are walked; the room is the smallest bounded face holding the point. Free wall ends are run on by
* ROOM_GAP so that walls drawn a hair apart still close the room. Openings do not cut footprints: a door
* keeps its room closed.
* ponytail: O(n²) edge intersections (fine for a few hundred walls, run on a click).
*/
export function roomAt(walls, point) {
    const edges = [];
    for (const wall of walls) {
        const f = wallFootprint(wall, walls);
        const { dir } = wallFrame(wall);
        const run = (p, sign, joined) => (joined ? p : add(p, scale(dir, sign * ROOM_GAP)));
        const quad = [run(f.a, -1, f.aJoined), run(f.b, 1, f.bJoined), run(f.bOut, 1, f.bJoined), run(f.aOut, -1, f.aJoined)];
        if (pointInPolygon(point, quad)) return null; // inside a wall
        quad.forEach((p, i) => edges.push([p, quad[(i + 1) % 4]]));
    }
    // cut every edge where the others meet it (crossings, touching ends, collinear overlaps)
    const pieces = [];
    for (const [i, [p, q]] of edges.entries()) {
        const d = sub(q, p);
        const lengthSq = dotp(d, d);
        if (lengthSq < 1e-12) continue;
        const cuts = [0, 1];
        for (const [j, [r, s]] of edges.entries()) {
            if (i === j) continue;
            const e = sub(s, r);
            const den = cross(d, e);
            if (Math.abs(den) > 1e-12) {
                const t = cross(sub(r, p), e) / den, u = cross(sub(r, p), d) / den;
                if (t > 1e-9 && t < 1 - 1e-9 && u > -1e-9 && u < 1 + 1e-9) cuts.push(t);
            } else if (Math.abs(cross(sub(r, p), d)) < 1e-9) {
                // collinear: the other's ends that fall inside this edge
                for (const x of [r, s]) {
                    const t = dotp(sub(x, p), d) / lengthSq;
                    if (t > 1e-9 && t < 1 - 1e-9) cuts.push(t);
                }
            }
        }
        cuts.sort((x, y) => x - y);
        for (let k = 1; k < cuts.length; k++) {
            if (cuts[k] - cuts[k - 1] > 1e-9) pieces.push([add(p, scale(d, cuts[k - 1])), add(p, scale(d, cuts[k]))]);
        }
    }
    // planar graph: merged vertices, each piece once, both directions
    const keyOf = (p) => `${Math.round(p[0] / ROOM_GRID)}|${Math.round(p[1] / ROOM_GRID)}`;
    const vertices = new Map(); // key -> { p, out: [neighbor keys] }
    const seen = new Set();
    for (const [p, q] of pieces) {
        const kp = keyOf(p), kq = keyOf(q);
        if (kp === kq) continue;
        const id = kp < kq ? `${kp}#${kq}` : `${kq}#${kp}`;
        if (seen.has(id)) continue;
        seen.add(id);
        for (const [k, x] of [[kp, p], [kq, q]]) if (!vertices.has(k)) vertices.set(k, { p: x, out: [] });
        vertices.get(kp).out.push(kq);
        vertices.get(kq).out.push(kp);
    }
    // outgoing edges sorted counter-clockwise by angle
    const angle = (from, to) => Math.atan2(vertices.get(to).p[1] - vertices.get(from).p[1], vertices.get(to).p[0] - vertices.get(from).p[0]);
    for (const [k, v] of vertices) v.out.sort((x, y) => angle(k, x) - angle(k, y));
    // face walk: from u -> v, go on along the edge just clockwise of v -> u (the face stays on the left)
    const used = new Set();
    let best = null;
    for (const [start, v0] of vertices) {
        for (const first of v0.out) {
            if (used.has(`${start}>${first}`)) continue;
            const loop = [];
            let u = start, v = first, guard = 0;
            while (!used.has(`${u}>${v}`) && guard++ < 100000) {
                used.add(`${u}>${v}`);
                loop.push(vertices.get(u).p);
                const around = vertices.get(v).out;
                const back = around.indexOf(u);
                const next = around[(back - 1 + around.length) % around.length];
                u = v;
                v = next;
            }
            if (loop.length < 3 || signedArea(loop) <= 1e-9 || !pointInPolygon(point, loop)) continue;
            const area = polygonArea(loop);
            if (best == null || area < best.area) best = { loop, area };
        }
    }
    if (best == null) return null;
    // clean: spikes (dangling edges walked both ways) and collinear points
    const clean = removeSpikes(best.loop);
    return clean.filter((p, i) => {
        const prev = clean[(i - 1 + clean.length) % clean.length], next = clean[(i + 1) % clean.length];
        return Math.abs(cross(sub(p, prev), sub(next, p))) > 1e-9;
    });
}
