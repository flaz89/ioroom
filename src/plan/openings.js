/*
* Doors and windows inside the walls of the floor plan model (wall.openings).
*/
import { JOIN_EPSILON, sub, add, scale, cross, dotp, pointInPolygon } from './geom.js';
import { T_JOINT_SIN, wallFrame, faceOffsets, wallFootprint, updateWall } from './walls.js';

// ---------------------------------------------------------------------------------------------------
// OPENINGS (doors / windows): holes through a wall, stored IN the wall (wall.openings), so they move,
// split and flip with it and sync / undo with the plan.
// opening: { id, type: 'door' | 'window', offset, width, height, sill, hinge?, swing? } in meters: offset =
// distance from the wall's start `a` to the opening's CENTER along the drawn line; sill = bottom above the
// floor (0 = door). Doors: hinge 'start' (default, the side towards `a`) | 'end'; swing 'in' (default, the
// leaf opens on the wall's inner side, -normal) | 'out'. Floor-level openings (sill 0): floorSide 'in'
// (default) | 'out' = the room whose floor runs on through the wall's thickness under it (openingFloors).
// Doors and windows alike: operation 'swing' (hinged leaves) | 'flush' (doors only: hinged, flush with the wall,
// no casing: "porta a raso"; drawn as 'swing' in 2D; flushSide 'in' | 'out' = the face the leaf is flush with,
// default the swing side = pull, the other = push: doorModel.js) | 'slide' (doors: sliding on a wall face, the
// swing side; windows: each leaf on its own track in the reveal, all sliding over the one fixed at the
// hinge end) | 'pocket' (doors only: sliding into the wall); leaves 1..4 (default 1): see openingLeaves. Windows also have
// 'standard' (their default: the plain window symbol; a fixed sash in 3D) and 'hole' (a bare hole: no frame,
// no sash), doors 'passage' (the same for a door). openingOperation(opening) reads it.
// Open / closed in 3D is NOT stored here: store openDoors (planSlice.js), out of the undo history.
// ---------------------------------------------------------------------------------------------------
export const OPENING_DEFAULTS = {
    door: { width: 0.9, height: 2.1, sill: 0 },
    window: { width: 1.2, height: 1.4, sill: 0.9 }
};
export const MIN_LINTEL = 0.05; // meters of wall always kept above an opening (the wall's top is never cut)
export const MIN_OPENING_SIZE = 0.3; // meters: smallest width / height of an opening

export const newOpeningId = () => `o-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/*
* The openings of a wall as rectangles CLIPPED to the wall: [{ opening, from, to, bottom, top }] (from / to
* along the drawn line from `a`, bottom / top above the floor). Clipped when read, never in the data:
* shortening a wall hides the part of an opening past its end, lengthening it again brings it back.
* Shared by the 3D geometry and the areas (roomLayout.js), so they always agree.
*/
export function openingRects(wall, height) {
    const { length } = wallFrame(wall);
    return (wall.openings ?? []).map((opening) => ({
        opening,
        from: Math.max(0, opening.offset - opening.width / 2),
        to: Math.min(length, opening.offset + opening.width / 2),
        bottom: Math.min(opening.sill, height),
        top: Math.min(opening.sill + opening.height, height - MIN_LINTEL)
    })).filter((rect) => rect.to - rect.from > 1e-6 && rect.top - rect.bottom > 1e-6);
}

// How an opening opens, its type's default when not set: doors 'swing', windows 'standard' (a window has no
// 'pocket': an old one reads as 'slide')
export const openingOperation = (opening) => (opening.type === 'window'
    ? (opening.operation === 'pocket' ? 'slide' : opening.operation ?? 'standard')
    : opening.operation ?? 'swing');
export const MAX_LEAVES = 4;
// A pocket door has at most 2 leaves (one track: they part, one into each side of the wall)
export const openingMaxLeaves = (opening) => (opening.type === 'door' && openingOperation(opening) === 'pocket' ? 2 : MAX_LEAVES);

/*
* The LEAVES of an opening spanning from..to along its wall's line: [{ from, to, towardsStart }], equal
* widths, in order. towardsStart = the leaf's fixed side is its start-side edge: the hinge of a swing leaf,
* the side a sliding / pocket leaf slides away to. A leaf in the first half goes towards the start, one in
* the second half towards the end (a pair parts in the middle), the middle leaf of an odd count follows
* opening.hinge ('start' default | 'end'): 1 leaf = the classic single hinge choice.
*/
export function openingLeaves(opening, from, to) {
    const count = Math.min(openingMaxLeaves(opening), Math.max(1, Math.round(opening.leaves ?? 1)));
    const width = (to - from) / count;
    const middle = (count - 1) / 2;
    return Array.from({ length: count }, (_, i) => ({
        from: from + i * width,
        to: from + (i + 1) * width,
        towardsStart: i < middle || (i === middle && opening.hinge !== 'end')
    }));
}

/*
* FLOOR UNDER FLOOR-LEVEL OPENINGS (doors, French windows: sill 0): no threshold, the floor of the room on
* the opening's floorSide ('in' = the wall's inner side, -normal; 'out') runs on through the wall's
* thickness to the other face. The room is the floor found just past that face (the other side's if none
* there, e.g. an outside door; none at all = the wall keeps its threshold).
* Returns [{ wallId, openingId, floorId, points: [[x, z] x 4] }] (the patch, between the two faces).
*/
export function openingFloors(level) {
    const patches = [];
    for (const wall of level.walls) {
        const { dir, normal } = wallFrame(wall);
        const { inner, outer } = faceOffsets(wall);
        const at = (t, offset) => add(add(wall.a, scale(dir, t)), scale(normal, offset));
        for (const { opening, from, to, bottom } of openingRects(wall, wall.height ?? level.wallHeight)) {
            if (bottom > 1e-6) continue;
            const middle = (from + to) / 2;
            // just past each face (5 cm): the inner side lies towards -normal from the inner face
            const sides = {
                in: at(middle, Math.min(inner, outer) - FLOOR_PROBE),
                out: at(middle, Math.max(inner, outer) + FLOOR_PROBE)
            };
            const order = opening.floorSide === 'out' ? ['out', 'in'] : ['in', 'out'];
            const floor = order.map((side) => level.floors.find((f) => pointInPolygon(sides[side], f.points))).find(Boolean);
            if (floor == null) continue;
            patches.push({
                wallId: wall.id, openingId: opening.id, floorId: floor.id,
                points: [at(from, inner), at(to, inner), at(to, outer), at(from, outer)]
            });
        }
    }
    return patches;
}
const FLOOR_PROBE = 0.05; // meters past a wall face where the room's floor is looked for

/*
* The level with a new opening of `type` (OPENING_DEFAULTS size) on wall `wallId`, centered in the widest
* free stretch of the wall (between its ends and the other openings). Narrower than the default when the
* stretch is shorter (a 90 cm wall gets a door that fills it, to be resized); null below MIN_OPENING_SIZE.
*/
export function addOpening(level, wallId, type, id = newOpeningId()) {
    const wall = level.walls.find((item) => item.id === wallId);
    if (wall == null) return null;
    const { length } = wallFrame(wall);
    const size = OPENING_DEFAULTS[type];
    const taken = (wall.openings ?? []).map((o) => [o.offset - o.width / 2, o.offset + o.width / 2]).sort((p, q) => p[0] - q[0]);
    let best = [0, 0], cursor = 0;
    for (const [from, to] of [...taken, [length, length]]) {
        if (from - cursor > best[1] - best[0]) best = [cursor, from];
        cursor = Math.max(cursor, to);
    }
    const free = best[1] - best[0];
    if (free < MIN_OPENING_SIZE) return null;
    const opening = { id, type, offset: (best[0] + best[1]) / 2, ...size, width: Math.min(size.width, free) };
    return updateWall(level, wallId, { openings: [...(wall.openings ?? []), opening] });
}

/*
* The level with opening `openingId` of wall `wallId` merged with `patch` (e.g. { width: 1 }), or null when
* the result is not valid: smaller than MIN_OPENING_SIZE, negative sill, not entirely within the wall's line,
* closer than MIN_LINTEL to the wall's top, overlapping another opening of the wall, or a pocket door moved /
* widened where its pocket loses its room.
*/
export function updateOpening(level, wallId, openingId, patch) {
    const wall = level.walls.find((item) => item.id === wallId);
    const current = wall?.openings?.find((o) => o.id === openingId);
    if (current == null) return null;
    const next = { ...current, ...patch };
    const { length } = wallFrame(wall);
    const height = wall.height ?? level.wallHeight;
    const from = next.offset - next.width / 2, to = next.offset + next.width / 2;
    const isValid = next.width >= MIN_OPENING_SIZE - 1e-9 && next.height >= MIN_OPENING_SIZE - 1e-9 && next.sill >= 0
        && from >= -1e-9 && to <= length + 1e-9 && next.sill + next.height <= height - MIN_LINTEL + 1e-9
        && wall.openings.every((o) => o.id === openingId || o.offset + o.width / 2 <= from + 1e-9 || o.offset - o.width / 2 >= to - 1e-9);
    if (!isValid) return null;
    const result = updateWall(level, wallId, { openings: wall.openings.map((o) => (o.id === openingId ? next : o)) });
    // a pocket door is not MOVED or WIDENED into a spot without room for its pocket (pocketConflicts): refused
    // when a side that had room loses it; choosing 'pocket' in a tight spot stays allowed (a warning)
    if ((next.offset !== current.offset || next.width !== current.width) && openingOperation(current) === 'pocket') {
        const before = pocketConflicts(level, wallId, openingId) ?? [];
        if ((pocketConflicts(result, wallId, openingId) ?? []).some((side) => !before.includes(side))) return null;
    }
    return result;
}

/*
* RESIZE HANDLE (2D plan): the level with one EDGE of the opening ('start' | 'end': its side towards the wall's
* a / b) moved to `t` meters along the wall's line, the other edge fixed. `t` is clamped: never past the
* neighbor opening or the wall's end on that side, never closer than MIN_OPENING_SIZE to the other edge.
* Null when the opening is gone (or the result is invalid for another reason: updateOpening).
*/
export function resizeOpening(level, wallId, openingId, edge, t) {
    const wall = level.walls.find((item) => item.id === wallId);
    const opening = wall?.openings?.find((o) => o.id === openingId);
    if (opening == null) return null;
    const { length } = wallFrame(wall);
    const from = opening.offset - opening.width / 2, to = opening.offset + opening.width / 2;
    const others = wall.openings.filter((o) => o.id !== openingId);
    let a = from, b = to;
    if (edge === 'start') {
        const limit = Math.max(0, ...others.map((o) => o.offset + o.width / 2).filter((x) => x <= from + 1e-9));
        a = Math.min(Math.max(t, limit), to - MIN_OPENING_SIZE);
    } else {
        const limit = Math.min(length, ...others.map((o) => o.offset - o.width / 2).filter((x) => x >= to - 1e-9));
        b = Math.max(Math.min(t, limit), from + MIN_OPENING_SIZE);
    }
    return updateOpening(level, wallId, openingId, { offset: (a + b) / 2, width: b - a });
}

/*
* CLEAR DISTANCES of an opening along its wall (2D plan and 3D builder labels): from its edges to the NEAREST
* element on each side, i.e. the next opening of the same wall or, if none, the visible end of the wall's
* face (the mitered footprint: at a corner, the face of the other wall). Positions in meters along the
* wall's line: { from, to, before, after } (before <= from, after >= to); null when the opening is gone.
*/
export function openingClearances(level, wallId, openingId) {
    const wall = level.walls.find((item) => item.id === wallId);
    const opening = wall?.openings?.find((item) => item.id === openingId);
    if (opening == null) return null;
    const { dir } = wallFrame(wall);
    const footprint = wallFootprint(wall, level.walls);
    const along = (p) => (p[0] - wall.a[0]) * dir[0] + (p[1] - wall.a[1]) * dir[1];
    const from = opening.offset - opening.width / 2, to = opening.offset + opening.width / 2;
    const others = wall.openings.filter((item) => item.id !== openingId);
    const before = Math.max(along(footprint.a), ...others.map((o) => o.offset + o.width / 2).filter((t) => t <= from + 1e-9));
    const after = Math.min(along(footprint.b), ...others.map((o) => o.offset - o.width / 2).filter((t) => t >= to - 1e-9));
    return { from, to, before, after };
}

/*
* POCKET SPACE of a pocket door: the leaves sliding to each side need, on that side, a stretch of free wall as
* long as they are (the pocket). It is NOT free if it runs past the next opening of the wall or the visible
* end of its face (openingClearances: a corner, a free end), or across a wall joined at a T anywhere along
* it (an end within this wall's thickness, on either face). Only a warning (2D: red pocket, panel message):
* nothing is blocked. Returns the sides without room, e.g. ['start'], [] when it fits; null when the
* opening is not a pocket door (or is gone).
*/
export function pocketConflicts(level, wallId, openingId) {
    const wall = level.walls.find((item) => item.id === wallId);
    const opening = wall?.openings?.find((item) => item.id === openingId);
    if (opening == null || opening.type !== 'door' || openingOperation(opening) !== 'pocket') return null;
    const { before, after, from, to } = openingClearances(level, wallId, openingId);
    const leaves = openingLeaves(opening, from, to);
    const need = (towardsStart) => leaves.filter((leaf) => leaf.towardsStart === towardsStart).reduce((sum, leaf) => sum + leaf.to - leaf.from, 0);
    // the stretches along this wall's line taken by walls joined at a T (ends within its thickness, away from its ends)
    const { dir, normal, length } = wallFrame(wall);
    const { inner, outer } = faceOffsets(wall);
    const joints = level.walls.filter((item) => item !== wall).flatMap((item) => {
        const sin = Math.abs(cross(dir, wallFrame(item).dir));
        if (sin < T_JOINT_SIN) return [];
        return [item.a, item.b].flatMap((end) => {
            const rel = sub(end, wall.a);
            const t = dotp(rel, dir), across = dotp(rel, normal);
            if (across < Math.min(inner, outer) - JOIN_EPSILON || across > Math.max(inner, outer) + JOIN_EPSILON) return [];
            if (t <= JOIN_EPSILON || t >= length - JOIN_EPSILON) return [];
            const half = item.thickness / 2 / sin;
            return [[t - half, t + half]];
        });
    });
    const blocked = (a, b) => joints.some(([j0, j1]) => j1 > a + 1e-6 && j0 < b - 1e-6);
    const sides = [];
    const toStart = need(true), toEnd = need(false);
    if (toStart > 0 && (from - toStart < before - 1e-6 || blocked(from - toStart, from))) sides.push('start');
    if (toEnd > 0 && (to + toEnd > after + 1e-6 || blocked(to, to + toEnd))) sides.push('end');
    return sides;
}

// The level without opening `openingId` of wall `wallId`
export function removeOpening(level, wallId, openingId) {
    const wall = level.walls.find((item) => item.id === wallId);
    return updateWall(level, wallId, { openings: (wall?.openings ?? []).filter((o) => o.id !== openingId) });
}
