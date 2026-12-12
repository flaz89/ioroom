/*
* Dormers and holes in the pitched roofs of the floor plan (ceiling.roof.dormers / ceiling.roof.holes).
*/
import { sub, dotp, polygonArea, pointInPolygon, segmentsCross } from './geom.js';
import { wallFootprint } from './walls.js';
import { floorPolygon } from './floors.js';
import { ceilingHeight, inwardEdges, lineDistance, roofFacets, facetNormal, BEAM_SIZE } from './roof.js';

/*
* DORMERS (abbaini) on a pitched ceiling: roof.dormers = [{ id, eave, t, width, setback, eaveHeight,
* ridgeHeight }]. A gable dormer standing on the facet of eave `eave` (any facet), its ridge HORIZONTAL and
* square to that eave:
* - t: the dormer's axis along the eave (meters from the eave's start point), width: between its cheeks;
* - setback: from the eave line to the dormer's front (0 = flush with the eave);
* - eaveHeight / ridgeHeight: its own eave and ridge, m above the level's 0 like the roof's (the pitch of its
*   two small facets follows);
* - hipOffset (optional): hip mode, the two heights derived instead (resolveDormer).
* In plan (dormerLines) it is three lines square to the eave: the two cheeks (the width) and the ridge. The
* facet under it rises by k per meter from its eave (facetSlope), so every plan distance d from the eave is a
* roof height base + k d: the cheeks run from the front back to where the roof reaches the dormer's eave
* height, the ridge to where it reaches the ridge height (the dormer's roof meets the main one there). So the
* ridge's LENGTH and the ridge HEIGHT are the same thing seen twice: dragging the ridge's back end sets the
* height, and the other way round.
* In 3D (dormerSolids): two triangular CHEEKS and two small roof facets reaching back to the valley lines
* where they meet the main roof. The FRONT is left OPEN (Flavio, 24/10): the wall with its windows there is
* placed by the user (dormerSolids.front gives its outline for that later). The main facet is OPEN under the dormer (dormerFootprint:
* the hole, so the dormer's room is seen from inside).
*/
export const DORMER_LIMITS = { minWidth: 0.4, minWall: 0.05 }; // m: narrowest dormer; front wall / rise above
export const newDormerId = () => `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

// Rise per meter (square to the eave) of the facet of eave `eave`, and its depth (largest distance of its
// points from the eave line): from the facet's plane, so it holds for moved hip ridges too. null: no facet
function facetSlope(ceiling, level, eave) {
    const facet = (roofFacets(ceiling, level) ?? []).find((item) => item.edge === eave);
    if (!facet) return null;
    const edge = inwardEdges(ceiling.points)[eave];
    const [nx, ny, nz] = facetNormal(facet.points);
    const k = (-nx / ny) * edge.n[0] + (-nz / ny) * edge.n[1];
    const depth = Math.max(...facet.points.map((p) => lineDistance(edge, [p[0], p[2]])));
    return { edge, k, depth, base: ceilingHeight(ceiling, level) };
}

/*
* A dormer's PLAN lines, or null when it does not fit (see dormerFits): { front: [left, right], cheeks:
* [[front, back], [front, back]], ridge: [front, back], frontHeight (the main roof's height along the front),
* k (the facet's slope), edge }. Points [x, z]; "left" = towards the eave's start point.
*/
export function dormerLines(ceiling, level, dormer) {
    const facet = facetSlope(ceiling, level, dormer.eave);
    if (!facet || facet.k <= 1e-6) return null;
    const { edge, k, base } = facet;
    const at = (along, inward) => [edge.p[0] + edge.dir[0] * along + edge.n[0] * inward, edge.p[1] + edge.dir[1] * along + edge.n[1] * inward];
    const sideDistance = (dormer.eaveHeight - base) / k;  // where the roof reaches the dormer's eave height
    const ridgeDistance = (dormer.ridgeHeight - base) / k; // ... its ridge height
    const half = dormer.width / 2;
    return {
        edge, k, depth: facet.depth,
        frontHeight: base + k * dormer.setback,
        sideDistance, ridgeDistance,
        front: [at(dormer.t - half, dormer.setback), at(dormer.t + half, dormer.setback)],
        cheeks: [-1, 1].map((s) => [at(dormer.t + s * half, dormer.setback), at(dormer.t + s * half, sideDistance)]),
        ridge: [at(dormer.t, dormer.setback), at(dormer.t, ridgeDistance)]
    };
}

// True when the dormer fits its facet: inside the eave's length, a front wall above the roof, an eave below
// the ridge, its ridge meeting the roof before the facet ends
export function dormerFits(ceiling, level, dormer) {
    const facet = facetSlope(ceiling, level, dormer.eave);
    if (!facet || facet.k <= 1e-6) return false;
    const { edge, k, depth, base } = facet;
    const { minWidth, minWall } = DORMER_LIMITS;
    const ridgeDistance = (dormer.ridgeHeight - base) / k;
    return dormer.width >= minWidth - 1e-9
        && dormer.t - dormer.width / 2 >= -1e-9 && dormer.t + dormer.width / 2 <= edge.length + 1e-9
        && dormer.setback >= -1e-9
        && dormer.eaveHeight >= base + k * dormer.setback + minWall - 1e-9 // a front wall
        && dormer.ridgeHeight >= dormer.eaveHeight + minWall - 1e-9         // a pitched roof
        && ridgeDistance <= depth + 1e-9;                                   // meets the roof inside the facet
}

/*
* A dormer's SOLIDS for the 3D, or null when it does not fit: { roofs: [{ dir, points }] (the two small
* facets, same shape as roofFacets: dir = along the dormer's eaves), walls: [{ normal, along, points }]
* (the two cheeks: outward normal, horizontal direction along the wall, for the UVs), front: the open gable's
* outline (not built) }.
* Points [x, y, z]. Frame: a = along the main eave, d = in from it (planModel inward normal), y = height.
*/
export function dormerSolids(ceiling, level, dormer) {
    if (!dormerFits(ceiling, level, dormer)) return null;
    const { edge, frontHeight, sideDistance, ridgeDistance } = dormerLines(ceiling, level, dormer);
    const P = (a, d, y) => [edge.p[0] + edge.dir[0] * a + edge.n[0] * d, y, edge.p[1] + edge.dir[1] * a + edge.n[1] * d];
    const { t, setback: sb, eaveHeight: e, ridgeHeight: h } = dormer;
    const w = dormer.width / 2;
    const along3 = [edge.dir[0], 0, edge.dir[1]], in3 = [edge.n[0], 0, edge.n[1]];
    return {
        // each small facet: its eave (a = t -/+ w, at the eave height), the ridge (a = t, at the ridge height),
        // back to the valley: from where the main roof reaches the eave height to where it reaches the ridge's
        roofs: [-1, 1].map((s) => ({ dir: edge.n, points: [P(t + s * w, sb, e), P(t, sb, h), P(t, ridgeDistance, h), P(t + s * w, sideDistance, e)] })),
        // cheeks: triangles between the main roof, the dormer's eave line and the front
        walls: [-1, 1].map((s) => ({ normal: along3.map((c) => s * c), along: in3, points: [P(t + s * w, sb, frontHeight), P(t + s * w, sb, e), P(t + s * w, sideDistance, e)] })),
        // the OPEN front (gable): from the main roof (horizontal there: the front is parallel to the eave) up to
        // the eaves and the ridge; not built
        front: { normal: in3.map((c) => -c), along: along3, points: [P(t - w, sb, frontHeight), P(t + w, sb, frontHeight), P(t + w, sb, e), P(t, sb, h), P(t - w, sb, e)] }
    };
}
/*
* The plan outline of what a dormer covers on its facet, the HOLE cut in the main roof (roomLayout.js):
* [front left, front right, right cheek's back, ridge's back, left cheek's back], [x, z]; null when it does
* not fit. ponytail: a dormer reaching past its facet (a hip line) is cut on its own facet only.
*/
export function dormerFootprint(ceiling, level, dormer) {
    if (!dormerFits(ceiling, level, dormer)) return null;
    const { front, cheeks, ridge } = dormerLines(ceiling, level, dormer);
    return [front[0], front[1], cheeks[1][1], ridge[1], cheeks[0][1]];
}

/*
* The DORMER over plan point `p` of a ceiling: { dormer, heightAt([x, z]) } (heightAt: its roof's underside,
* ridge height minus its pitch x the distance from its axis; valid inside its footprint), or null when no
* dormer covers p. Used by the walls (roomLayout wallTops): under a dormer their top follows its roof.
*/
export function dormerAt(ceiling, level, p) {
    for (const dormer of roofDormers(ceiling, level)) {
        const footprint = dormerFootprint(ceiling, level, dormer);
        if (!footprint || !pointInPolygon(p, footprint)) continue;
        const { edge } = dormerLines(ceiling, level, dormer);
        const pitch = (dormer.ridgeHeight - dormer.eaveHeight) / (dormer.width / 2);
        const offAxis = (q) => Math.abs((q[0] - edge.p[0]) * edge.dir[0] + (q[1] - edge.p[1]) * edge.dir[1] - dormer.t);
        return { dormer, heightAt: (q) => dormer.ridgeHeight - pitch * offAxis(q) };
    }
    return null;
}

/*
* DORMER BEAMS (with the roof's exposed beams on: roof.beams), DORMER_BEAM_SIZE square section:
* - two VALLEY beams (kind 'valley') along the lines where the dormer's roof meets the main one: from the
*   dormer ridge's back end down to its cheeks' back ends, and ON along the same line (it lies in the main
*   roof's plane, so it stays under the roof) to the first WALL face it meets in plan, cut flush on that face
*   (it rests on the wall); with no wall ahead (within the ceiling) it stops at the cheek's back end;
* - a HEADER (kind 'header', trave di testa): horizontal, parallel to the main eave, where the dormer's ridge
*   meets the roof, its top on the main roof; it spans the bay the dormer stands in: on each side of the
*   dormer's axis it runs to the first roof beam its line crosses (`rafters`: roofBeams of the ceiling,
*   rafters AND hip beams: a dormer on a hip's end facet sits between two hip beams) and is CUT on that beam's
*   side face (any angle); with no beam on a side it stops at the dormer's cheek.
* - the valleys are cut on the header's front face and, between themselves, on the dormer's axis plane.
* Same shape as roofBeams entries ({ kind, top, across, down, depth, width }) plus `clips`: [{ point, normal }]
* vertical planes the solid is cut by, keeping the side where (p - point) . normal <= 0 (roomLayout).
*/
// meters: valleys 15 x 15 at most; the HEADER is deeper (20) so the valleys, whose top is already lower at the
// joint, still get about their full depth above its bottom (as in carpentry: the header is the deeper member)
export const DORMER_BEAM_SIZE = { width: 0.15, depth: 0.15, headerDepth: 0.2 };
const VALLEY_LIFT = 0.005; // m: the valleys' bottom this much above the header's at the joint (never below it)

// Where a valley running from `from` through `through` (3D, its top line) meets the first wall face beyond
// `through` in plan (inside the ceiling): { point (3D, on the line), clip (the face's vertical plane, keeping
// the valley's side) }, or null. The line goes on past `through` (beyond: at most the ceiling's outline).
function valleyWallStop(level, ceiling, from, through) {
    const p0 = [from[0], from[2]], p1 = [through[0], through[2]];
    const d = [p1[0] - p0[0], p1[1] - p0[1]];
    const run = Math.hypot(d[0], d[1]);
    if (run < 1e-9) return null;
    let best = null;
    for (const wall of level.walls) {
        const f = wallFootprint(wall, level.walls);
        for (const [q0, q1] of [[f.a, f.b], [f.aOut, f.bOut]]) {
            const e = [q1[0] - q0[0], q1[1] - q0[1]];
            const den = d[0] * e[1] - d[1] * e[0];
            if (Math.abs(den) < 1e-12) continue;
            const w = [q0[0] - p0[0], q0[1] - p0[1]];
            const s = (w[0] * e[1] - w[1] * e[0]) / den;  // along the valley (1 = `through`)
            const u = (w[0] * d[1] - w[1] * d[0]) / den;  // along the face
            if (s <= 1 - 1e-9 || u < -1e-9 || u > 1 + 1e-9) continue;
            const hit = [p0[0] + d[0] * s, p0[1] + d[1] * s];
            if (!pointInPolygon(hit, ceiling.points)) continue;
            if (best === null || s < best.s) best = { s, e, hit };
        }
    }
    if (!best) return null;
    // the beam's box runs ON past the face (by its own width, plenty for any angle under ~80 degrees) and the
    // face's plane cuts it: the whole end lies on the wall, its outer edge included (an oblique valley's square
    // end left that corner short of the wall)
    const past = best.s + DORMER_BEAM_SIZE.width / run;
    const point = [0, 1, 2].map((j) => from[j] + (through[j] - from[j]) * past);
    // the face's vertical plane; normal pointing away from the valley's start (keep the valley's side)
    const length = Math.hypot(best.e[0], best.e[1]);
    let n = [-best.e[1] / length, best.e[0] / length];
    if (n[0] * d[0] + n[1] * d[1] < 0) n = [-n[0], -n[1]];
    return { point, clip: { point: [best.hit[0], 0, best.hit[1]], normal: [n[0], 0, n[1]] } };
}

export function dormerBeams(ceiling, level, rafters = []) {
    if (!ceiling.roof?.beams) return [];
    return roofDormers(ceiling, level).flatMap((dormer) => {
        if (!dormerFits(ceiling, level, dormer)) return [];
        const { edge, k, sideDistance, ridgeDistance } = dormerLines(ceiling, level, dormer);
        const P = (a, d, y) => [edge.p[0] + edge.dir[0] * a + edge.n[0] * d, y, edge.p[1] + edge.dir[1] * a + edge.n[1] * d];
        const { t, eaveHeight: e, ridgeHeight: h } = dormer;
        const w = dormer.width / 2;
        const { width, depth } = DORMER_BEAM_SIZE;
        const top = P(t, ridgeDistance, h);
        const in3 = [edge.n[0], 0, edge.n[1]], dir3 = [edge.dir[0], 0, edge.dir[1]];
        // the header hangs square to the main roof (its sides lean with the roof): down vector and front face plane
        // (through its front top edge, containing the eave direction and `down`), normal pointing into the header
        const l = Math.hypot(k, 1);
        const headerDown = [edge.n[0] * k / l, -1 / l, edge.n[1] * k / l];
        const frontNormal = (() => {
            const [a, b] = [dir3, headerDown];
            let n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
            if (n[0] * in3[0] + n[2] * in3[2] < 0) n = n.map((c) => -c);
            const length = Math.hypot(...n);
            return n.map((c) => c / length);
        })();
        const headerFront = { point: P(t, ridgeDistance - width / 2, h), normal: frontNormal };
        // valleys: down square to the beam in its vertical plane (sides vertical); a valley is a fold DOWN in the
        // roof's underside, so a flat top centred on it stays under both roofs (no drop needed). From the ridge's
        // back end, cut on the header's front face and on the axis plane (each keeps its own side)
        const valleys = [-1, 1].map((s) => {
            const cheekBack = P(t + s * w, sideDistance, e);
            const wallStop = valleyWallStop(level, ceiling, top, cheekBack);
            const bottom = wallStop ? wallStop.point : cheekBack;
            const run = Math.hypot(bottom[0] - top[0], bottom[2] - top[2]);
            const across = [-(bottom[2] - top[2]) / run, 0, (bottom[0] - top[0]) / run];
            const d = [bottom[0] - top[0], bottom[1] - top[1], bottom[2] - top[2]];
            let down = [across[1] * d[2] - across[2] * d[1], across[2] * d[0] - across[0] * d[2], across[0] * d[1] - across[1] * d[0]];
            const length = Math.hypot(...down) * (down[1] > 0 ? -1 : 1);
            down = down.map((c) => c / length);
            const axisPlane = { point: P(t, 0, 0), normal: dir3.map((c) => -s * c) };
            // depth: at the JOINT (the header's front face) the valley's bottom stays VALLEY_LIFT above the header's
            // bottom. There the valley's top is already lower than the header's (it falls from the ridge's back end
            // along the valley), so its depth is what is left between that top and the header's bottom
            // (the slope and the inward run are taken along the whole valley: it may go on past the cheek to a wall)
            const bottomIn = lineDistance(edge, [bottom[0], bottom[2]]);
            const toJoint = (width / 2) * run / Math.max(1e-9, ridgeDistance - bottomIn); // plan run to the face
            const jointTop = h - (h - bottom[1]) / run * toJoint;
            const headerBottom = h - DORMER_BEAM_SIZE.headerDepth / l; // header: top at h, drops depth x cos(pitch)
            const room = (jointTop - headerBottom - VALLEY_LIFT) / Math.abs(down[1]);
            const valleyDepth = Math.max(0.02, Math.min(depth, room));
            return { kind: 'valley', top: [top, bottom], across, down, depth: valleyDepth, width, clips: [headerFront, axisPlane, ...(wallStop ? [wallStop.clip] : [])] };
        });
        // header: on each side of the axis, the nearest roof beam (rafter or hip) its line crosses; cut on that
        // beam's side face towards the dormer
        const headerAt = (a) => [edge.p[0] + edge.dir[0] * a + edge.n[0] * ridgeDistance, edge.p[1] + edge.dir[1] * a + edge.n[1] * ridgeDistance];
        const h0 = headerAt(0), h1 = headerAt(1);
        const stops = { [-1]: null, [1]: null };
        for (const beam of rafters) {
            const [p, q] = beam.top.map((c) => [c[0], c[2]]);
            const d = [q[0] - p[0], q[1] - p[1]], hd = [h1[0] - h0[0], h1[1] - h0[1]];
            const den = hd[0] * d[1] - hd[1] * d[0];
            if (Math.abs(den) < 1e-9) continue; // parallel to the header
            const wv = [p[0] - h0[0], p[1] - h0[1]];
            const a = (wv[0] * d[1] - wv[1] * d[0]) / den;            // along the eave, where the header line crosses it
            const u = (wv[0] * hd[1] - wv[1] * hd[0]) / den;          // along the beam (0..1: on it)
            if (u < -1e-6 || u > 1 + 1e-6) continue;
            const side = Math.sign(a - t);
            if (side === 0) continue;
            if (stops[side] === null || Math.abs(a - t) < Math.abs(stops[side].a - t)) stops[side] = { a, beam, d };
        }
        const ends = [-1, 1].map((side) => (stops[side] ? stops[side].a : t + side * w));
        const clips = [-1, 1].flatMap((side) => {
            const stop = stops[side];
            if (!stop) return [];
            // the stopping beam's side face towards the dormer: its centre line moved by half its width
            const length = Math.hypot(stop.d[0], stop.d[1]);
            let n = [-stop.d[1] / length, stop.d[0] / length];             // horizontal, square to the beam
            const toAxis = [edge.dir[0] * -side, edge.dir[1] * -side];
            if (n[0] * toAxis[0] + n[1] * toAxis[1] < 0) n = [-n[0], -n[1]];  // pointing towards the dormer
            const half = (stop.beam.width ?? BEAM_SIZE.width) / 2;
            const c = stop.beam.top[0];
            // keep the dormer's side: (p - face) . (-n) <= 0
            return [{ point: [c[0] + n[0] * half, 0, c[2] + n[1] * half], normal: [-n[0], 0, -n[1]] }];
        });
        const header = {
            kind: 'header', depth: DORMER_BEAM_SIZE.headerDepth, width, clips,
            top: [P(ends[0], ridgeDistance, h), P(ends[1], ridgeDistance, h)],
            across: in3,
            down: headerDown // square to the main roof, downwards
        };
        return [...valleys, header];
    });
}

// Surface id of a ceiling's dormer walls (fronts and cheeks: a material of their own, bill of quantities)
export const dormerWallsFaceId = (ceilingId) => `${ceilingId}~dormerwalls`;

/*
* The ceiling's dormers (none: []), as BUILT: with `level`, a dormer in hip mode (hipOffset set) gets its
* derived heights (resolveDormer). The stored data stays the user's intent; only withDormers / updateDormer read
* it raw. Without `level`: the stored dormers as they are.
*/
export const roofDormers = (ceiling, level = null) => (ceiling.roof?.dormers ?? []).map((dormer) => (level ? resolveDormer(ceiling, level, dormer) : dormer));

/*
* HIP MODE (Flavio, 25/10): a dormer between two hip beams with its VALLEYS PARALLEL to them, at a clear gap
* `hipOffset` (m, beam side to beam side in plan) set by the user. Its width stays free (the cheeks on the walls:
* the whole opening), so the two heights are derived, and follow any change of width, position or main roof:
* - a valley is parallel to its hip when its plan ratio (inward per meter along) is the hip's r; the valley
*   runs over half the width, so ridgeDistance = sideDistance + r * width / 2;
* - the valley's axis is the hip's axis moved by gap + both half widths towards the dormer: through the cheek
*   point (run from the corner, sideDistance) that gives sideDistance = r * run - axes * sqrt(1 + r^2).
* With a hip on both sides the tighter one rules (the gap is exact there, larger on the other side: equal on a
* rectangle, where both hips are at the same angle). A facet with no oblique side (a gable): unchanged.
*/
export function resolveDormer(ceiling, level, dormer) {
    if (dormer.hipOffset == null) return dormer;
    const facet = facetSlope(ceiling, level, dormer.eave);
    const hips = facetHipRatios(ceiling, level, dormer.eave);
    if (!facet || !hips || facet.k <= 1e-6) return dormer;
    const axes = dormer.hipOffset + (BEAM_SIZE.width + DORMER_BEAM_SIZE.width) / 2;
    const half = dormer.width / 2;
    const sides = [[hips.left, dormer.t - half], [hips.right, facet.edge.length - dormer.t - half]]
        .filter(([r]) => r !== null)
        .map(([r, run]) => ({ r, side: r * run - axes * Math.hypot(1, r) }));
    if (sides.length === 0) return dormer;
    const { r, side } = sides.reduce((a, b) => (b.side < a.side ? b : a));
    return { ...dormer, eaveHeight: facet.base + facet.k * side, ridgeHeight: facet.base + facet.k * (side + r * half) };
}

// True when the dormer's facet has an oblique side (a hip): hip mode applies
export function dormerOnHips(ceiling, level, dormer) {
    const hips = facetHipRatios(ceiling, level, dormer.eave);
    return !!hips && (hips.left !== null || hips.right !== null);
}

/*
* The two SIDES of the facet of eave `eave`, from each eave corner: { left, right }, each the plan ratio r
* (inward / along, along measured from that corner towards the other) of an oblique side, or null for a side
* square to the eave or leaning outward. A side = the steepest ray from its corner to the facet's points.
* ponytail: exact for convex facets (all the generated ones on convex outlines); a concave outline may pick a
* far vertex, then walk the facet's polygon from the corner instead.
*/
function facetHipRatios(ceiling, level, eave) {
    const facet = (roofFacets(ceiling, level) ?? []).find((item) => item.edge === eave);
    if (!facet) return null;
    const edge = inwardEdges(ceiling.points)[eave];
    const local = facet.points.map((p) => {
        const q = [p[0] - edge.p[0], p[2] - edge.p[1]];
        return [q[0] * edge.dir[0] + q[1] * edge.dir[1], q[0] * edge.n[0] + q[1] * edge.n[1]];
    });
    const side = (fromEnd) => {
        const angle = Math.max(...local.filter(([, d]) => d > 1e-6).map(([a, d]) => Math.atan2(d, fromEnd ? edge.length - a : a)));
        return angle < Math.PI / 2 - 1e-3 ? Math.tan(angle) : null;
    };
    return { left: side(false), right: side(true) };
}

// The level with ceiling `ceilingId`'s dormers replaced by fn(dormers)
const withDormers = (level, ceilingId, fn) => ({
    ...level,
    ceilings: (level.ceilings ?? []).map((item) => (item.id === ceilingId ? { ...item, roof: { ...item.roof, dormers: fn(item.roof?.dormers ?? []) } } : item))
});

/*
* The level with a NEW dormer on the facet under plan point `point` (its axis there), or null when the point
* is on no facet or a default dormer does not fit. Defaults: 1.40 m wide, front 0.50 m back from the eave, a
* 1.20 m front wall, a 30 degree roof (all edited afterwards); narrower / lower when the facet is small.
*/
export function addDormer(level, ceilingId, point, id = newDormerId()) {
    const ceiling = (level.ceilings ?? []).find((item) => item.id === ceilingId);
    const facet = ceiling && (roofFacets(ceiling, level) ?? []).find((item) => pointInPolygon(point, item.points.map((p) => [p[0], p[2]])));
    if (!facet) return null;
    const { edge, k, depth, base } = facetSlope(ceiling, level, facet.edge);
    const t = (point[0] - edge.p[0]) * edge.dir[0] + (point[1] - edge.p[1]) * edge.dir[1];
    for (const [width, setback, wall] of [[1.4, 0.5, 1.2], [1, 0.3, 0.8], [0.6, 0.1, 0.4]]) {
        const half = width / 2;
        const eaveHeight = base + k * setback + wall;
        const dormer = {
            id, eave: facet.edge, width, setback, eaveHeight,
            t: Math.min(Math.max(t, half), edge.length - half),
            // a 30 degree dormer roof, but never past the facet (its ridge must meet the roof)
            ridgeHeight: Math.min(eaveHeight + Math.tan(Math.PI / 6) * half, base + k * depth - 0.01)
        };
        if (dormerFits(ceiling, level, dormer)) return withDormers(level, ceilingId, (dormers) => [...dormers, dormer]);
    }
    return null;
}

// The level with dormer `dormerId` of ceiling `ceilingId` merged with `patch`, or null when it would not fit
export function updateDormer(level, ceilingId, dormerId, patch) {
    const ceiling = (level.ceilings ?? []).find((item) => item.id === ceilingId);
    const dormer = ceiling && (ceiling.roof?.dormers ?? []).find((item) => item.id === dormerId); // stored (raw)
    if (!dormer) return null;
    const next = { ...dormer, ...patch };
    return dormerFits(ceiling, level, resolveDormer(ceiling, level, next)) ? withDormers(level, ceilingId, (dormers) => dormers.map((item) => (item.id === dormerId ? next : item))) : null;
}

// The level without dormer `dormerId` of ceiling `ceilingId`
export const removeDormer = (level, ceilingId, dormerId) => withDormers(level, ceilingId, (dormers) => dormers.filter((item) => item.id !== dormerId));

/*
* A dormer dragged in the plan (PlanView2D.jsx): `handle` = 'ridgeBack' (sets the ridge height: the roof's
* height where the back end is), 'front' (the setback), 'cheek0' / 'cheek1' (that cheek only: the other one
* stays, so each can sit on its own wall) or 'move' (along the eave and the setback together, by the pointer's
* displacement from `start`). `to` = the pointer, plan [x, z].
* SNAPS (`snap` = { lines: [[p, q]] (wall faces), radius (m) }): a cheek moved near a wall face parallel to the
* dormer's axis sits on it (for 'move': the cheek closer to a face); the ridge's back end near the MAIN ridge
* (the facet's top) goes to it (same height as the main ridge).
* Returns the level, or null when the result would not fit (the caller keeps the last valid one).
*/
export function dragDormer(level, ceilingId, dormerId, handle, to, start, startDormer, snap = null) {
    const ceiling = (level.ceilings ?? []).find((item) => item.id === ceilingId);
    const facet = ceiling && facetSlope(ceiling, level, startDormer.eave);
    if (!facet) return null;
    const { edge, k, base, depth } = facet;
    const along = (p) => (p[0] - edge.p[0]) * edge.dir[0] + (p[1] - edge.p[1]) * edge.dir[1];
    const inward = (p) => lineDistance(edge, p);
    const radius = snap?.radius ?? 0;
    // the wall faces parallel to the dormer's axis (square to the eave), as positions along the eave
    const wallAlongs = (snap?.lines ?? []).filter(([p, q]) => {
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        return length > 1e-6 && Math.abs(((q[0] - p[0]) * edge.dir[0] + (q[1] - p[1]) * edge.dir[1]) / length) < 0.02;
    }).map(([p]) => along(p));
    // the nearest wall position within the radius, or null
    const nearestWall = (a) => wallAlongs.reduce((best, w) => (Math.abs(w - a) <= radius && (best === null || Math.abs(w - a) < Math.abs(best - a)) ? w : best), null);
    const [left, right] = [startDormer.t - startDormer.width / 2, startDormer.t + startDormer.width / 2];
    let patch;
    if (handle === 'ridgeBack' && startDormer.hipOffset != null) return dragHipGap(level, ceilingId, dormerId, inward(to), startDormer);
    if (handle === 'ridgeBack') {
        const d = Math.abs(inward(to) - depth) <= radius ? depth : inward(to); // onto the main ridge
        patch = { ridgeHeight: base + k * d };
    } else if (handle === 'front') patch = { setback: inward(to) };
    else if (handle === 'cheek0' || handle === 'cheek1') {
        const a = nearestWall(along(to)) ?? along(to);
        const [l, r] = handle === 'cheek0' ? [a, right] : [left, a];
        patch = { t: (l + r) / 2, width: Math.abs(r - l) };
    } else {
        const delta = [to[0] - start[0], to[1] - start[1]];
        let dAlong = delta[0] * edge.dir[0] + delta[1] * edge.dir[1];
        const dIn = delta[0] * edge.n[0] + delta[1] * edge.n[1];
        // snap the cheek that lands closer to a wall face
        const snaps = [left + dAlong, right + dAlong].map((a) => { const w = nearestWall(a); return w === null ? null : w - a; }).filter((s) => s !== null);
        if (snaps.length > 0) dAlong += snaps.reduce((best, s) => (Math.abs(s) < Math.abs(best) ? s : best));
        // the front moves with the dormer and so does the roof under it: the heights follow by k x the move
        patch = { t: startDormer.t + dAlong, setback: startDormer.setback + dIn, eaveHeight: startDormer.eaveHeight + k * dIn, ridgeHeight: startDormer.ridgeHeight + k * dIn };
    }
    return updateDormer(level, ceilingId, dormerId, patch);
}

/*
* HIP MODE, the ridge's back end dragged (Flavio 26/10): it sets the GAP to the hips instead of the ridge height
* (derived there, resolveDormer). The back end at `d` (in from the eave) = the ruling side's
* sideDistance + r * width / 2, so that side's axes distance is (r * run - (d - r * half)) / sqrt(1 + r^2), the gap
* that minus both half widths. Each side is tried (the one that rules at that gap is the one that resolves back
* to `d`); the gap stays >= 0 (closest: the beams touch). Returns the level, or null when it would not fit.
*/
function dragHipGap(level, ceilingId, dormerId, d, dormer) {
    const ceiling = (level.ceilings ?? []).find((item) => item.id === ceilingId);
    const facet = facetSlope(ceiling, level, dormer.eave);
    const hips = facetHipRatios(ceiling, level, dormer.eave);
    if (!facet || !hips) return null;
    const half = dormer.width / 2;
    const widths = (BEAM_SIZE.width + DORMER_BEAM_SIZE.width) / 2;
    const gaps = [[hips.left, dormer.t - half], [hips.right, facet.edge.length - dormer.t - half]]
        .filter(([r]) => r !== null)
        .map(([r, run]) => Math.max(0, (r * run - (d - r * half)) / Math.hypot(1, r) - widths));
    const tries = gaps.map((gap) => updateDormer(level, ceilingId, dormerId, { hipOffset: gap })).filter(Boolean);
    const backEnd = (next) => {
        const resolved = roofDormers(next.ceilings.find((item) => item.id === ceilingId), next).find((item) => item.id === dormerId);
        return (resolved.ridgeHeight - facet.base) / facet.k;
    };
    // the gap whose dormer's back end lands nearest the pointer
    return tries.reduce((best, next) => (best === null || Math.abs(backEnd(next) - d) < Math.abs(backEnd(best) - d) ? next : best), null);
}

/*
* ROOF HOLES (Flavio, 26/10): ceiling.roof.holes = [{ id, points }], a polygon DRAWN in the plan (any shape)
* = a vertical volume that cuts the roof: openings now, skylights and recessed terraces later. A hole is BUILT
* (roofHoleFacets) when it lies inside ONE facet (all its points, its outline included: facets are convex) and
* does not overlap that facet's dormers nor an earlier hole (sharing an edge is fine: the triangulation takes
* touching holes, checked); else it stays in the data but cuts nothing (the plan shows it red), e.g.
* after the roof changed under it. The facet is derived, never stored.
*/
export const newRoofHoleId = () => `h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
export const roofHoles = (ceiling) => ceiling.roof?.holes ?? [];

const HOLE_TOLERANCE = 0.001; // m: a hole's point this close to an outline is ON it (shared edges, the eave)
const outlineEdges = (points) => points.map((p, i) => [p, points[(i + 1) % points.length]]);
// distance from p to the outline of polygon `points`
function outlineDistance(p, points) {
    return Math.min(...outlineEdges(points).map(([a, b]) => {
        const d = sub(b, a), l = dotp(d, d);
        const t = l > 0 ? Math.min(1, Math.max(0, dotp(sub(p, a), d) / l)) : 0;
        return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t);
    }));
}
// p strictly inside `points`, farther than HOLE_TOLERANCE from its outline
const deepInside = (p, points) => pointInPolygon(p, points) && outlineDistance(p, points) > HOLE_TOLERANCE;

// True when two simple polygons overlap (edges crossing, or a point of one inside the other); sharing an edge
// or a vertex (within HOLE_TOLERANCE) does not count: a hole drawn against a dormer's side
function polygonsOverlap(a, b) {
    if (outlineEdges(a).some(([p, q]) => outlineEdges(b).some(([r, s]) => segmentsCross(p, q, r, s)))) return true;
    // the vertex average: catches a polygon drawn again on another's outline (nothing crosses, nothing inside)
    const mean = (points) => [0, 1].map((c) => points.reduce((sum, p) => sum + p[c], 0) / points.length);
    return [...a, mean(a)].some((p) => deepInside(p, b)) || [...b, mean(b)].some((p) => deepInside(p, a));
}

// The holes that cut the roof: [{ hole, edge }] (edge = the facet's eave index), in the data's order
export function roofHoleFacets(ceiling, level) {
    const facets = roofFacets(ceiling, level) ?? [];
    const taken = {}; // eave index -> outlines already cut there (dormers first)
    for (const dormer of roofDormers(ceiling, level)) {
        const outline = dormerFootprint(ceiling, level, dormer);
        if (outline) (taken[dormer.eave] ??= []).push(outline);
    }
    const built = [];
    for (const hole of roofHoles(ceiling)) {
        const facet = facets.find((item) => {
            const plan = item.points.map((p) => [p[0], p[2]]);
            // on its outline counts as inside (a hole up to the eave); the mean point decides between two facets
            // a hole only touches (e.g. drawn against the ridge)
            const mean = [0, 1].map((c) => hole.points.reduce((sum, p) => sum + p[c], 0) / hole.points.length);
            return pointInPolygon(mean, plan) && hole.points.every((p) => pointInPolygon(p, plan) || outlineDistance(p, plan) <= HOLE_TOLERANCE);
        });
        if (!facet || (taken[facet.edge] ?? []).some((outline) => polygonsOverlap(outline, hole.points))) continue;
        (taken[facet.edge] ??= []).push(hole.points);
        built.push({ hole, edge: facet.edge });
    }
    return built;
}

// The level with ceiling `ceilingId`'s holes replaced by fn(holes)
const withRoofHoles = (level, ceilingId, fn) => ({
    ...level,
    ceilings: (level.ceilings ?? []).map((item) => (item.id === ceilingId ? { ...item, roof: { ...item.roof, holes: fn(roofHoles(item)) } } : item))
});
// The level when hole `holeId` of `ceilingId` is valid (floorPolygon) and built there, else null
function checkedHole(level, ceilingId, holeId) {
    const ceiling = (level.ceilings ?? []).find((item) => item.id === ceilingId);
    return ceiling && roofHoleFacets(ceiling, level).some(({ hole }) => hole.id === holeId) ? level : null;
}

// The level with a NEW hole drawn in the plan (`points`, drawing order), or null when not a valid polygon,
// not inside one facet of that pitched ceiling, or overlapping a dormer / another hole
export function addRoofHole(level, ceilingId, points, id = newRoofHoleId()) {
    const clean = floorPolygon(points);
    const ceiling = (level.ceilings ?? []).find((item) => item.id === ceilingId);
    if (!clean || !ceiling?.roof) return null;
    return checkedHole(withRoofHoles(level, ceilingId, (holes) => [...holes, { id, points: clean }]), ceilingId, id);
}

// The level with vertex `index` of hole `holeId` moved to `to`, or null when the hole would not be valid
export function moveRoofHoleVertex(level, ceilingId, holeId, index, to) {
    const ceiling = (level.ceilings ?? []).find((item) => item.id === ceilingId);
    const hole = ceiling && roofHoles(ceiling).find((item) => item.id === holeId);
    const clean = hole && floorPolygon(hole.points.map((p, i) => (i === index ? to : p)));
    if (!clean) return null;
    return checkedHole(withRoofHoles(level, ceilingId, (holes) => holes.map((item) => (item.id === holeId ? { ...item, points: clean } : item))), ceilingId, holeId);
}

export const removeRoofHole = (level, ceilingId, holeId) => withRoofHoles(level, ceilingId, (holes) => holes.filter((item) => item.id !== holeId));

// SNAP TARGETS for drawing / editing a hole of `ceiling` in the plan (PlanView2D.jsx): the facets' outlines
// (eaves, ridge, hips), the dormers' footprints and the other holes: { vertices, segments } ([x, z]), so a hole
// can share a dormer's side or an eave exactly
export function roofHoleTargets(ceiling, level, skipHoleId = null) {
    const outlines = [
        ...(roofFacets(ceiling, level) ?? []).map((facet) => facet.points.map((p) => [p[0], p[2]])),
        ...roofDormers(ceiling, level).map((dormer) => dormerFootprint(ceiling, level, dormer)).filter(Boolean),
        ...roofHoles(ceiling).filter((hole) => hole.id !== skipHoleId).map((hole) => hole.points)
    ];
    return { vertices: outlines.flat(), segments: outlines.flatMap(outlineEdges) };
}

// The hole of a ceiling under plan point `point` (the smallest), or null
export function roofHoleAt(ceiling, point) {
    const hits = roofHoles(ceiling).filter((hole) => pointInPolygon(point, hole.points));
    return hits.reduce((best, hole) => (best == null || polygonArea(hole.points) < polygonArea(best.points) ? hole : best), null);
}
