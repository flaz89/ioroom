/*
* Walls of the floor plan model: the default plan, the active level, footprints (mitered corners, T joints), bounds, wall editing. Data shapes: see planModel.js.
*/
import { JOIN_EPSILON, sub, add, scale, cross, same, intersect, rot, dotp } from './geom.js';

export const DEFAULT_WALL_HEIGHT = 2.7;
export const DEFAULT_THICKNESS = 0.15;
export const T_JOINT_SIN = Math.sin((10 * Math.PI) / 180); // walls closer than this to parallel never make a T joint
export const MIN_WALL_LENGTH = 0.05; // meters: editing never makes a wall shorter than this

// The test room of the first versions: 6 x 6 m, open towards +Z. Same face ids as before (materials kept).
export const DEFAULT_PLAN = {
    levels: [{
        id: 'L0',
        name: 'Ground floor',
        elevation: 0,
        wallHeight: DEFAULT_WALL_HEIGHT,
        floors: [{ id: 'floor', points: [[-3, -3], [3, -3], [3, 3], [-3, 3]] }],
        walls: [
            { id: 'wall-left', name: 'Left wall', a: [-3, 3], b: [-3, -3], thickness: DEFAULT_THICKNESS },
            { id: 'wall-back', name: 'Back wall', a: [-3, -3], b: [3, -3], thickness: DEFAULT_THICKNESS },
            { id: 'wall-right', name: 'Right wall', a: [3, -3], b: [3, 3], thickness: DEFAULT_THICKNESS }
        ]
    }]
};

// The level being worked on
export const activeLevel = (plan) => plan.levels[0];

// The plan with the level being worked on replaced by `level` (the other levels untouched)
export const withActiveLevel = (plan, level) => ({ ...plan, levels: [level, ...plan.levels.slice(1)] });

// Unit direction a -> b, outward normal, length
export function wallFrame(wall) {
    const d = sub(wall.b, wall.a);
    const length = Math.hypot(d[0], d[1]);
    const dir = scale(d, 1 / length);
    return { dir, normal: [dir[1], -dir[0]], length };
}

/*
* Where a wall's two faces are, as signed distances from its drawn line along its normal (thickness side):
* - align undefined ('side', default): the line IS the inner face, the thickness grows on the normal side;
* - align 'center': the line is the wall's axis, half of the thickness on each side;
* - align 'right': the line is the outer face, the thickness grows towards -normal.
* { inner, outer } (inner = the face towards -normal, the side the room sees for a side-aligned wall).
*/
const ALIGN_SHARES = { left: 0, center: 0.5, right: 1 }; // share of the thickness on the -normal side of the line
export const wallJustify = (wall) => wall.align ?? 'left';
export function faceOffsets(wall) {
    const share = ALIGN_SHARES[wallJustify(wall)];
    return { inner: -wall.thickness * share, outer: wall.thickness * (1 - share) };
}

// A wall seen from its corner `end`: direction leaving the corner, and its faces as offsets along
// rot(away): left (larger) / right (smaller), and whether the left one is the inner face
function sidesAt(wall, end) {
    const { dir, normal } = wallFrame(wall);
    const away = same(end, wall.a) ? dir : scale(dir, -1);
    const sign = dotp(rot(away), normal) > 0 ? 1 : -1;
    const { inner, outer } = faceOffsets(wall);
    const oi = inner * sign, oo = outer * sign;
    return { away, left: Math.max(oi, oo), right: Math.min(oi, oo), leftIsInner: oi > oo };
}

/*
* Footprint of a wall: { a, b, aOut, bOut, aJoined, bJoined } (2D, room space): inner face corners a / b,
* outer face corners aOut / bOut, and whether each end is joined to other walls (no end face there).
* Corners where walls meet are MITERED face by face: going around the corner, a wall's left face meets the
* next wall's right face (and its right face the previous wall's left face), whatever the walls' drawing
* direction, thickness side or alignment (side / center), and with any number of walls at the corner.
* Parallel faces (straight continuation) are cut square. A wall that CONTINUES STRAIGHT through the corner
* (another wall leaves it in the opposite direction: a split wall, a T or X junction) is cut square on both
* faces: the through walls stay one straight wall and a branch butts against their faces (mitering the
* through wall with the branch left a triangular hole on the far face).
* T JOINT ON AN UNSPLIT WALL: an end with no other wall at that corner but lying WITHIN another wall's
* thickness (its line, a face or in between: as closedLoops), away from that wall's ends (a traced or detected
* partition, a door's wall run on to a wall, a wall drawn up to a face), butts against that wall's near face:
* both faces stop there, no end face (joined). The wall it meets stays whole.
*/
export function wallFootprint(wall, walls) {
    const corner = (end) => {
        const mine = sidesAt(wall, end);
        const R = rot(mine.away);
        const square = (offset) => add(end, scale(R, offset));
        const others = walls.filter((item) => item !== wall && (same(item.a, end) || same(item.b, end))).map((item) => sidesAt(item, end));
        let left = square(mine.left), right = square(mine.right);
        const isThrough = others.some((other) => Math.abs(cross(mine.away, other.away)) < 1e-6 && dotp(mine.away, other.away) < 0);
        if (others.length > 0 && !isThrough) {
            // angle from this wall to each other wall, counter-clockwise in (0, 2π]
            const base = Math.atan2(mine.away[1], mine.away[0]);
            const turn = (other) => {
                let d = Math.atan2(other.away[1], other.away[0]) - base;
                while (d <= 1e-9) d += 2 * Math.PI;
                return d;
            };
            const next = others.reduce((best, other) => (turn(other) < turn(best) ? other : best));     // towards +angle
            const previous = others.reduce((best, other) => (turn(other) > turn(best) ? other : best)); // towards -angle
            const meet = (offset, other, otherOffset) =>
                intersect(square(offset), mine.away, add(end, scale(rot(other.away), otherOffset)), other.away) ?? square(offset);
            left = meet(mine.left, next, next.right);
            right = meet(mine.right, previous, previous.left);
        }
        let joined = others.length > 0;
        if (!joined) {
            // T joint on an unsplit wall: the end within another wall's thickness, strictly between its ends
            const through = walls.find((item) => {
                if (item === wall) return false;
                const { dir, normal, length } = wallFrame(item);
                const { inner, outer } = faceOffsets(item);
                const rel = sub(end, item.a);
                const t = dotp(rel, dir), across = dotp(rel, normal);
                return across >= Math.min(inner, outer) - JOIN_EPSILON && across <= Math.max(inner, outer) + JOIN_EPSILON
                    && t > JOIN_EPSILON && t < length - JOIN_EPSILON && Math.abs(cross(dir, mine.away)) > T_JOINT_SIN;
            });
            if (through) {
                const { dir, normal } = wallFrame(through);
                const { inner, outer } = faceOffsets(through);
                const offset = dotp(mine.away, normal) > 0 ? Math.max(inner, outer) : Math.min(inner, outer); // the face towards this wall
                const base = add(through.a, scale(normal, offset));
                left = intersect(square(mine.left), mine.away, base, dir) ?? left;
                right = intersect(square(mine.right), mine.away, base, dir) ?? right;
                joined = true;
            }
        }
        return { inner: mine.leftIsInner ? left : right, outer: mine.leftIsInner ? right : left, joined };
    };
    const atA = corner(wall.a), atB = corner(wall.b);
    return { a: atA.inner, b: atB.inner, aOut: atA.outer, bOut: atB.outer, aJoined: atA.joined, bJoined: atB.joined };
}

// Bounds of a level: { min: [x, z], max: [x, z], center, radius } (walls included). An empty level (no
// walls, no floors) gets the bounds of the default 6 x 6 m room, so sun, compass and views stay sized.
export function levelBounds(level) {
    const found = [...level.floors.flatMap((floor) => floor.points), ...level.walls.flatMap((wall) => {
        const f = wallFootprint(wall, level.walls);
        return [f.a, f.b, f.aOut, f.bOut];
    })];
    const points = found.length > 0 ? found : [[-3, -3], [3, 3]];
    const min = [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))];
    const max = [Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
    const center = scale(add(min, max), 0.5);
    return { min, max, center, radius: Math.hypot(max[0] - center[0], max[1] - center[1]) };
}

/*
* Bounds of everything the project shows: the plan (levelBounds) plus its underlay drawing when there is one
* (its rectangle in plan meters, turned by its rotation). Same shape as levelBounds. Sizes the 3D view's
* zoom-out limit and the floor grid, so a big drawing or building is never cut off.
*/
export function sceneBounds(level) {
    const plan = levelBounds(level);
    const u = level.underlay;
    if (!u?.width || !u?.height || !u?.metersPerPixel) return plan;
    const hw = (u.width * u.metersPerPixel) / 2, hh = (u.height * u.metersPerPixel) / 2;
    const c = Math.cos(u.rotation ?? 0), s = Math.sin(u.rotation ?? 0);
    const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, z]) => [u.center[0] + x * c - z * s, u.center[1] + x * s + z * c]);
    const points = [plan.min, plan.max, ...corners];
    const min = [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))];
    const max = [Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
    const center = scale(add(min, max), 0.5);
    return { min, max, center, radius: Math.hypot(max[0] - center[0], max[1] - center[1]) };
}

// Distinct wall end points of a level ([x, z]); joined ends count once (corners of the plan editor)
export function levelVertices(level) {
    const vertices = [];
    for (const wall of level.walls) {
        for (const end of [wall.a, wall.b]) if (!vertices.some((v) => same(v, end))) vertices.push(end);
    }
    return vertices;
}

/*
* Moves the corner at `from` to `to`: every wall end on that corner moves with it, so joined walls stay
* joined. Floors are independent of the walls and stay where they are. Returns the new level, or null when a wall would become shorter
* than MIN_WALL_LENGTH (the editor keeps the last valid position).
*/
export function moveVertex(level, from, to) {
    const move = (point) => (same(point, from) ? [to[0], to[1]] : point);
    const walls = level.walls.map((wall) => (same(wall.a, from) || same(wall.b, from)
        ? { ...wall, a: move(wall.a), b: move(wall.b) }
        : wall));
    const isValid = walls.every((wall) => Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]) >= MIN_WALL_LENGTH);
    if (!isValid) return null;
    return { ...level, walls };
}

/*
* The level with wall `wallId`'s drawn line moved to `justify` ('left' face | 'center' axis | 'right' face, seen
* along a -> b) WITHOUT moving the wall: faces, materials and openings stay where they are, only the line (its
* corners' anchor) changes. Walls continuing it straight (same thickness and axis: a split wall) get the same
* line, so the straight run stays one wall. Each corner moves with the line: onto the crossing of the new line
* with a non-parallel wall joined there (that wall's end slides along its own line), else just shifted.
* Returns null if a wall would become shorter than MIN_WALL_LENGTH.
* ponytail: a parallel wall of another thickness joined straight on is shifted with the corner (it tilts slightly).
*/
export function setWallJustify(level, wallId, justify) {
    const wall = level.walls.find((item) => item.id === wallId);
    if (wall == null) return null;
    const axisOf = (item) => { // a point of the wall's axis and its direction
        const { dir, normal } = wallFrame(item);
        const { inner, outer } = faceOffsets(item);
        return { point: add(item.a, scale(normal, (inner + outer) / 2)), dir };
    };
    // the straight run: walls joined end to end, parallel, same thickness, same axis
    const run = [wall];
    for (let i = 0; i < run.length; i++) {
        const base = axisOf(run[i]);
        for (const other of level.walls) {
            if (run.includes(other) || other.thickness !== wall.thickness) continue;
            const joined = [run[i].a, run[i].b].some((end) => same(end, other.a) || same(end, other.b));
            const o = axisOf(other);
            if (joined && Math.abs(cross(base.dir, o.dir)) < 1e-6 && Math.abs(cross(sub(o.point, base.point), base.dir)) < JOIN_EPSILON) run.push(other);
        }
    }
    // the new line of each run wall: the same place for all (seen from the selected wall's normal)
    const { normal: n0 } = wallFrame(wall);
    const target = ALIGN_SHARES[justify];
    const shifts = new Map(run.map((item) => {
        const { normal } = wallFrame(item);
        const share = dotp(normal, n0) > 0 ? target : 1 - target; // 'left' of the opposite direction is the other face
        const align = Object.keys(ALIGN_SHARES).find((key) => ALIGN_SHARES[key] === share);
        const delta = item.thickness * (share - ALIGN_SHARES[wallJustify(item)]);
        return [item, { shift: scale(normal, delta), align }];
    }));
    // corners: every end of the run moves to its new place, with the walls joined there
    const moves = []; // [from, to]
    for (const item of run) {
        const { dir } = wallFrame(item);
        for (const end of [item.a, item.b]) {
            if (moves.some(([from]) => same(from, end))) continue;
            const shifted = add(end, shifts.get(item).shift);
            const across = level.walls.find((other) => !run.includes(other) && (same(other.a, end) || same(other.b, end))
                && Math.abs(cross(dir, wallFrame(other).dir)) > 1e-6);
            moves.push([end, across ? (intersect(shifted, dir, across.a, wallFrame(across).dir) ?? shifted) : shifted]);
        }
    }
    const moveEnd = (point) => moves.find(([from]) => same(from, point))?.[1] ?? point;
    const walls = level.walls.map((item) => {
        const a = moveEnd(item.a), b = moveEnd(item.b);
        if (!shifts.has(item)) return a === item.a && b === item.b ? item : { ...item, a, b };
        const { align: _old, ...rest } = item;
        const { align } = shifts.get(item);
        return { ...rest, a, b, ...(align === 'left' ? {} : { align }) };
    });
    if (walls.some((item) => Math.hypot(item.b[0] - item.a[0], item.b[1] - item.a[1]) < MIN_WALL_LENGTH)) return null;
    return { ...level, walls };
}

// Editable ranges of a wall (meters), shared by the plan editor's fields
export const WALL_LIMITS = {
    thickness: { min: 0.05, max: 1 },
    height: { min: 0.1, max: 10 }
};

// The level with wall `wallId` merged with `patch` (e.g. { thickness: 0.3 })
/*
* PARAPET (wall.parapet, m above the floor in front of it; roomLayout wallTops): a wall under a roof whose
* face on the lower roof side stays on the roof while the other face drops to this height: a sloped top towards
* that side (a recessed terrace's front wall). null = back to following the roof. Null when out of the limits.
*/
export const PARAPET_LIMITS = { min: 0.1, max: 5 };
export function setWallParapet(level, wallId, height) {
    if (height != null && !(height >= PARAPET_LIMITS.min && height <= PARAPET_LIMITS.max)) return null; // also NaN
    return {
        ...level,
        walls: level.walls.map((wall) => {
            if (wall.id !== wallId) return wall;
            const { parapet: _old, ...rest } = wall;
            return height == null ? rest : { ...rest, parapet: height };
        })
    };
}

export function updateWall(level, wallId, patch) {
    return { ...level, walls: level.walls.map((wall) => (wall.id === wallId ? { ...wall, ...patch } : wall)) };
}

/*
* Sets the length of wall `wallId` keeping its start `a` fixed: the end `b` slides along the wall's
* direction, and walls joined at `b` follow (moveVertex). Returns null if a wall would become too short.
*/
export function setWallLength(level, wallId, length) {
    const wall = level.walls.find((item) => item.id === wallId);
    if (wall == null || !(length >= MIN_WALL_LENGTH)) return null;
    const { dir } = wallFrame(wall);
    return moveVertex(level, wall.b, [wall.a[0] + dir[0] * length, wall.a[1] + dir[1] * length]);
}

// New unique wall id (several devices can draw at the same time: time + random, never a counter)
export const newWallId = () => `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/*
* The level with a new wall from `a` to `b` (default thickness, level height). a -> b is the INNER line:
* the thickness grows on the left of the drawing direction as seen on the plan (screen y = world z), so a
* room drawn CLOCKWISE on screen gets its walls outside. Ends equal to existing corners join them.
* Returns null for a wall shorter than MIN_WALL_LENGTH.
*/
export function addWall(level, a, b, id = newWallId(), justify = 'left') {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < MIN_WALL_LENGTH) return null;
    // justify (wall tool option): where the thickness goes, seen along the drawing direction a -> b on the
    // plan: 'left' (the model's default side), 'right' (same line, a and b swapped), 'center' (axis)
    const [start, end] = justify === 'right' ? [b, a] : [a, b];
    const wall = { id, a: [start[0], start[1]], b: [end[0], end[1]], thickness: DEFAULT_THICKNESS, ...(justify === 'center' ? { align: 'center' } : {}) };
    return { ...level, walls: [...level.walls, wall] };
}

// Closest corner of the level to `point` within `maxDistance` meters, or null
export function nearestVertex(level, point, maxDistance) {
    let best = null, bestDistance = maxDistance;
    for (const vertex of levelVertices(level)) {
        const distance = Math.hypot(vertex[0] - point[0], vertex[1] - point[1]);
        if (distance <= bestDistance) { best = vertex; bestDistance = distance; }
    }
    return best;
}

/*
* Moves the thickness of wall `wallId` to the other side of its line: a and b are swapped, so the line the
* user drew stays where it is and the outward normal flips. The faces swap roles too: what was ':inner'
* is now ':outer' (the caller swaps the surface materials, planSlice.flipWallSide).
*/
export function flipWall(level, wallId) {
    // openings keep their place in the world: their offset is measured from the other end now, and they
    // keep their hinge / slide side and the side they open towards (start / end and inner / outer swap with the line)
    const mirror = (o, length) => ({
        ...o,
        offset: length - o.offset,
        hinge: o.hinge === 'end' ? 'start' : 'end', // doors and windows: hinged / sliding leaves (openingLeaves)
        swing: o.swing === 'out' ? 'in' : 'out',
        ...(o.flushSide ? { flushSide: o.flushSide === 'out' ? 'in' : 'out' } : {}), // flush door: its flush face
        // the floor filling a floor-level opening stays the same room's
        ...(o.sill === 0 ? { floorSide: o.floorSide === 'out' ? 'in' : 'out' } : {})
    });
    const flipped = (wall) => (wall.openings ? { openings: wall.openings.map((o) => mirror(o, wallFrame(wall).length)) } : {});
    return { ...level, walls: level.walls.map((wall) => (wall.id === wallId ? { ...wall, a: wall.b, b: wall.a, ...flipped(wall) } : wall)) };
}

// The level without wall `wallId` (floors untouched: they are rebuilt from closed perimeters later)
export function removeWall(level, wallId) {
    return { ...level, walls: level.walls.filter((wall) => wall.id !== wallId) };
}

/*
* Splits wall `wallId` in two at its middle: the first piece keeps the id (a -> middle), the second gets
* `newId` (middle -> b) and the same thickness / height. The pieces are joined at the middle (same point),
* so the new corner can then be dragged. Returns null if the pieces would be shorter than MIN_WALL_LENGTH.
*/
export function splitWall(level, wallId, newId = newWallId()) {
    const wall = level.walls.find((item) => item.id === wallId);
    if (wall == null || wallFrame(wall).length < 2 * MIN_WALL_LENGTH) return null;
    const middle = [(wall.a[0] + wall.b[0]) / 2, (wall.a[1] + wall.b[1]) / 2];
    const { name, ...rest } = wall; // eslint-disable-line no-unused-vars -- the second piece gets no name
    // each opening goes to the piece holding its center (an opening across the middle is clipped there)
    const half = wallFrame(wall).length / 2;
    const openings = wall.openings ?? [];
    const first = { ...wall, b: middle, ...(wall.openings ? { openings: openings.filter((o) => o.offset < half) } : {}) };
    const second = { ...rest, id: newId, a: middle,
        ...(wall.openings ? { openings: openings.filter((o) => o.offset >= half).map((o) => ({ ...o, offset: o.offset - half })) } : {}) };
    const walls = level.walls.flatMap((item) => (item.id === wallId ? [first, second] : [item]));
    return { ...level, walls };
}

// Face ids of a wall (keys of its materials in the store `surfaces`)
export const wallFaceIds = (wallId) => [`${wallId}:inner`, `${wallId}:outer`, `${wallId}:edge`];

// PLAYER START: the level with its start at { p, yaw } (null removes it), or null when the values are not numbers
export function setPlayerStart(level, start) {
    if (start == null) {
        const rest = { ...level };
        delete rest.playerStart;
        return rest;
    }
    const { p, yaw } = start;
    if (!(Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]) && Number.isFinite(yaw))) return null;
    return { ...level, playerStart: { p: [p[0], p[1]], yaw } };
}
