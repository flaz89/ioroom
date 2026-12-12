// Check for roomGeometry.js: node src/components/scene/level/room/roomGeometry.check.mjs
// Every face must point outwards and carry UVs = its position in meters along the face axes.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { boxFaces, faceOutline, floorGeometry, mergeFaces, spherecastFaces, surfaceIdAt } from './roomGeometry.js';
import { Mesh, PlaneGeometry, Raycaster, Sphere } from 'three';

const close = (a, b) => Math.abs(a - b) < 1e-6;
const faces = boxFaces([1, 2, 3], [0.2, 2.7, 6]);
const expected = { px: [1, 0, 0], nx: [-1, 0, 0], py: [0, 1, 0], ny: [0, -1, 0], pz: [0, 0, 1], nz: [0, 0, -1] };
for (const [name, geometry] of Object.entries(faces)) {
    const normal = new Vector3().fromBufferAttribute(geometry.attributes.normal, 0);
    assert.ok(normal.distanceTo(new Vector3(...expected[name])) < 1e-6, `${name} normal ${normal.toArray()}`);
    const p = new Vector3().fromBufferAttribute(geometry.attributes.position, 0);
    const [u, v] = [geometry.attributes.uv.getX(0), geometry.attributes.uv.getY(0)];
    const want = { px: [-p.z, p.y], nx: [p.z, p.y], py: [p.x, -p.z], ny: [p.x, p.z], pz: [p.x, p.y], nz: [-p.x, p.y] }[name];
    assert.ok(close(u, want[0]) && close(v, want[1]), `${name} uv ${u},${v} != ${want}`);
}
// the +X face sits on the box side: x = center + half size
assert.ok(close(new Vector3().fromBufferAttribute(faces.px.attributes.position, 0).x, 1.1));
// floor: 1 m apart along x = 1 unit of u
const floor = floorGeometry(6, 6);
const uv = floor.attributes.uv, pos = floor.attributes.position;
assert.ok(close(uv.getX(1) - uv.getX(0), pos.getX(1) - pos.getX(0)));
// merging: one geometry, and every triangle still maps to its face
const merged = mergeFaces([{ geometry: floor, surfaceId: 'floor' }, { geometry: faces.px, surfaceId: 'wall:inner' }]);
assert.equal(merged.geometry.index.count, floor.index.count + faces.px.index.count);
assert.equal(surfaceIdAt(merged.faceRanges, 0), 'floor');
assert.equal(surfaceIdAt(merged.faceRanges, 2), 'wall:inner');
assert.equal(surfaceIdAt(merged.faceRanges, 99), null);
// a ray onto the merged wall face reports a triangle of that face
const hit = new Raycaster(new Vector3(3, 2, 3), new Vector3(-1, 0, 0)).intersectObject(new Mesh(merged.geometry))[0];
assert.equal(surfaceIdAt(merged.faceRanges, hit.faceIndex), 'wall:inner');

// sphere pointers: per-face boxes, not the merged box (two walls 6 m apart: the middle touches nothing)
{
    const left = boxFaces([-3, 1, 0], [0.2, 2, 6]).px, right = boxFaces([3, 1, 0], [0.2, 2, 6]).nx;
    const walls = mergeFaces([{ geometry: left, surfaceId: 'left' }, { geometry: right, surfaceId: 'right' }]);
    const mesh = new Mesh(walls.geometry);
    mesh.updateMatrixWorld();
    const cast = (x) => { const hits = []; spherecastFaces(walls.faceRanges).call(mesh, new Sphere(new Vector3(x, 1, 0), 0.05), hits); return hits; };
    assert.equal(cast(0).length, 0);
    const hit = cast(2.88);
    assert.equal(hit.length, 1);
    assert.equal(surfaceIdAt(walls.faceRanges, hit[0].faceIndex), 'right');
    assert.ok(close(hit[0].point.x, 2.9) && close(hit[0].distance, 0.02));
}
{
    // a sloped face (attic roof pitch, eave at 1 m): a hand UNDER it is inside the face's box but far from
    // the face itself, so it must not touch it (it switched the right hand's ray off for good)
    const pitch = new PlaneGeometry(6, 4).rotateX(-Math.PI / 2).rotateZ(Math.atan2(3, 6)).translate(3, 2.5, 0);
    pitch.computeBoundingBox();
    const merged = mergeFaces([{ geometry: pitch, surfaceId: 'roof' }]);
    const mesh = new Mesh(merged.geometry);
    mesh.updateMatrixWorld();
    const cast = (x, y) => { const hits = []; spherecastFaces(merged.faceRanges).call(mesh, new Sphere(new Vector3(x, y, 0), 0.05), hits); return hits; };
    assert.ok(merged.faceRanges[0].box.containsPoint(new Vector3(3, 1.5, 0)));
    assert.equal(cast(3, 1.5).length, 0);
    assert.equal(cast(3, 2.47).length, 1); // touching the slope (2.5 m high there): still a hit
}
{
    // texture rotation: only the rotated face's uv change, in the merged copy; 90° = a texel on the right (u)
    // shows up (v): the UVs turn by -90°, (u, v) -> (v, -u)
    const a = floorGeometry(2, 2), b = floorGeometry(2, 2);
    const before = Array.from(a.attributes.uv.array);
    const merged = mergeFaces([{ geometry: a, surfaceId: 'a' }, { geometry: b, surfaceId: 'b', uvTransform: { rotation: 90 } }]);
    const uv = merged.geometry.attributes.uv, n = a.attributes.position.count;
    assert.deepEqual(Array.from(a.attributes.uv.array), before); // the face's own geometry untouched
    assert.deepEqual(Array.from(b.attributes.uv.array), before);
    for (let i = 0; i < n; i++) {
        assert.ok(close(uv.getX(i), before[2 * i]) && close(uv.getY(i), before[2 * i + 1]), 'unrotated face');
        assert.ok(close(uv.getX(n + i), before[2 * i + 1]) && close(uv.getY(n + i), -before[2 * i]), `90°: ${uv.getX(n + i)},${uv.getY(n + i)}`);
    }
    // any angle keeps distances (no stretching): 1 m apart stays 1 unit apart
    const c = floorGeometry(1, 1);
    const one = mergeFaces([{ geometry: c, surfaceId: 'c', uvTransform: { rotation: 33 } }]).geometry.attributes.uv;
    const d = (i, j) => Math.hypot(one.getX(i) - one.getX(j), one.getY(i) - one.getY(j));
    assert.ok(close(d(0, 1), 1) && close(d(0, 3), Math.SQRT2));
}
{
    // offset: the pattern moves right / up as seen, also when rotated. A texel at uv (0, 0) (seen at the origin without
    // a transform) must be seen at the offset point: the vertex there gets uv (0, 0)
    const at = (rotation, offset, point) => {
        const g = floorGeometry(4, 4); // py face: u = x, v = -z
        const uv = mergeFaces([{ geometry: g, surfaceId: 'f', uvTransform: { rotation, offset } }]).geometry.attributes.uv;
        const pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) if (close(pos.getX(i), point[0]) && close(-pos.getZ(i), point[1])) return [uv.getX(i), uv.getY(i)];
        throw new Error('no vertex there');
    };
    for (const rotation of [0, 90, 30]) {
        const [u, v] = at(rotation, [2, -2], [2, -2]); // a corner of the 4 x 4 floor (x = 2, z = 2)
        assert.ok(close(u, 0) && close(v, 0), `rotation ${rotation}: ${u},${v}`);
    }
}
{
    // outline: a 2 x 2 floor (2 triangles, the diagonal is shared) = 4 boundary ribbons, inside the square, lifted
    const ribbon = faceOutline([floorGeometry(2, 2)], 0.1, 0.003).attributes.position;
    assert.equal(ribbon.count, 4 * 6);
    for (let i = 0; i < ribbon.count; i++) {
        assert.ok(Math.abs(ribbon.getX(i)) <= 1 + 1e-6 && Math.abs(ribbon.getZ(i)) <= 1 + 1e-6, 'inside the face');
        assert.ok(close(ribbon.getY(i), 0.003), 'lifted along the normal');
        // every ribbon point is within 10 cm of the border
        assert.ok(Math.min(1 - Math.abs(ribbon.getX(i)), 1 - Math.abs(ribbon.getZ(i))) <= 0.1 + 1e-6, 'near the border');
    }
    // a wall face (vertical, other orientation): still inside, along its normal
    const side = faceOutline([boxFaces([0, 1, 0], [0.2, 2, 4]).px], 0.1).attributes.position;
    for (let i = 0; i < side.count; i++) assert.ok(close(side.getX(i), 0.103) && side.getY(i) >= -1e-6 && side.getY(i) <= 2 + 1e-6, 'wall ribbon');
}
console.log('roomGeometry: ok');
