// Check for bakeLed.js: node src/components/scene/level/room/bakeLed.check.mjs
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { PAD, aoAtlas } from './aoAtlas.js';
import { bakeInput } from './bakeAo.js';
import { DataUtils } from 'three';
import { bakeLedProbes, bakeLedTexels, finishLed, finishLedProbes, ledAtlasSize, ledEmitter, ledProbeGrid } from './bakeLed.js';
import { compositeLed, compositeLedVolume } from './ledComposite.js';
import { roomFaces } from './roomLayout.js';
import { DEFAULT_PLAN, activeLevel } from '../../../../plan/planModel.js';

// the 6 x 6 test room: back wall's inner face at z = -3, facing +Z
const faces = roomFaces(activeLevel(DEFAULT_PLAN));
const atlas = aoAtlas(faces.map((face) => face.geometry));
const size = ledAtlasSize(atlas.size);
const input = bakeInput(atlas.geometries);
const face = (id) => faces.findIndex((f) => f.surfaceId === id);

// value of a texel at a point of a face
const at = (values) => (faceIndex, point) => {
    const p = new Vector3(...point);
    const chart = atlas.charts.find((c) => c.face === faceIndex && Math.abs(p.clone().sub(c.origin).dot(c.normal)) < 1e-6);
    const rel = p.clone().sub(chart.origin);
    const scale = size / atlas.size; // same uv layout, finer texels
    const x = Math.floor((chart.x + PAD) * scale + rel.dot(chart.u) / atlas.texel * scale);
    const y = Math.floor((chart.y + PAD) * scale + rel.dot(chart.v) / atlas.texel * scale);
    return values[y * size + x];
};

// a 1 m strip on the back wall at 1.5 m, facing the room
const onWall = ledEmitter({ type: 'led', length: 1, position: [0, 1.5, -3], rotation: [0, 0, 0] });
// the same strip BEHIND the back wall (outside the room): the wall shadows it
const behind = ledEmitter({ type: 'led', length: 1, position: [0, 1.5, -3.5], rotation: [0, 0, 0] });
const started = performance.now();
const part = bakeLedTexels(size, input, [onWall, behind]);
console.log(`  bake ${(performance.now() - started).toFixed(0)} ms, LED atlas ${size}px (AO ${atlas.size}px)`);
const raw = part.values.map((list) => {
    const full = new Float32Array(size * size);
    part.texels.forEach((texel, i) => { full[texel] = list[i]; });
    return full;
});
const lit = at(raw[0]), shadowed = at(raw[1]);
const floor = face('floor');

const near = lit(floor, [0, 0, -2]), far = lit(floor, [0, 0, 2]);
console.log(`  floor 1 m out ${near.toFixed(4)}, 5 m out ${far.toFixed(5)}`);
assert.ok(near > 0 && far > 0, 'the floor in front is lit');
assert.ok(near > far * 5, 'falls off with the distance');
assert.ok(lit(face('wall-left:inner'), [-3, 1.5, -2.5]) > 0, 'the side wall is lit');
assert.equal(lit(face('wall-back:inner'), [1.5, 1.5, -3]), 0, 'never the wall it hangs on');
assert.equal(shadowed(floor, [0, 0, -2]), 0, 'a wall in between: no light');

// far from a short strip it is a point source: cos * cos * area / d^2
const small = ledEmitter({ type: 'led', length: 0.1, position: [0, 1.5, -3], rotation: [0, 0, 0] });
const smallPart = bakeLedTexels(size, input, [small]);
const point = [0.05, 0, 0.05];
const smallFull = new Float32Array(size * size);
smallPart.texels.forEach((texel, i) => { smallFull[texel] = smallPart.values[0][i]; });
const one = at(smallFull)(floor, point);
const l = new Vector3(...small.center).sub(new Vector3(point[0], 0.002, point[2]));
const expected = (l.y / l.length()) * (l.z / l.length()) * small.area / l.lengthSq();
assert.ok(Math.abs(one - expected) / expected < 0.1, `point source law (${one.toExponential(2)} vs ${expected.toExponential(2)})`);

// finished: one sparse layer per strip (16 bits of sqrt), composited with colors into half floats
const layers = finishLed(size, [part]);
assert.equal(layers.length, 2);
const [layer] = layers;
assert.ok(layer.max > 0 && layer.index.length === layer.value.length && layer.index.length > 0);
const map = compositeLed(size, [{ ...layer, color: [2, 1, 0] }, { ...layers[1], color: [0, 0, 0] }]);
const texelNear = Math.round(layer.index[layer.value.indexOf(Math.max(...layer.value))]);
const red = DataUtils.fromHalfFloat(map[texelNear * 4]), green = DataUtils.fromHalfFloat(map[texelNear * 4 + 1]);
assert.ok(Math.abs(red - 2 * layer.max) / (2 * layer.max) < 0.01, `composite: brightest texel = max x color (${red} vs ${2 * layer.max})`);
assert.ok(Math.abs(red - 2 * green) < red * 0.01 && map[texelNear * 4 + 2] === 0, 'color kept');
assert.equal(compositeLed(size, [{ ...layer, color: [0, 0, 0] }]).some((v) => v !== 0), false, 'off = nothing');

// probe grid (furniture): a strip on the back wall at 1.5 m, facing the room
const grid = ledProbeGrid(input);
const [nx, ny, nz] = grid.dims;
const probeAt = ([x, y, z]) => {
    const [i, j, k] = [x, y, z].map((v, a) => Math.round((v - grid.min[a]) / grid.cell));
    return i + nx * (j + ny * k);
};
const t1 = performance.now();
const probes = bakeLedProbes(grid, input, [onWall, behind]);
console.log(`  probes ${nx}x${ny}x${nz} (cell ${grid.cell} m) in ${(performance.now() - t1).toFixed(0)} ms`);
const cubeAt = (e, point) => {
    const i = probes.probes.indexOf(probeAt(point));
    return [...probes.values[e].subarray(i * 6, i * 6 + 6)];
};
const below = cubeAt(0, [0, 0.9, -2.4]);   // under and in front of the strip
assert.ok(below[2] > 0 && below[3] === 0, `a surface facing up is lit, facing down is not (${below.map((v) => v.toFixed(4))})`);
assert.ok(below[4] === 0, 'a surface facing away from the strip (+Z) is not lit');
assert.ok(below[5] > 0, 'a surface facing the wall with the strip (-Z) is lit');
assert.ok(cubeAt(1, [0, 0.9, -2.4]).every((v) => v === 0), 'a wall in between: no light');
assert.ok(cubeAt(0, [0, 0.9, 2.5])[5] < below[5] / 5, 'falls off with the distance');
const probeLayers = finishLedProbes(grid, [probes]);
const volume = compositeLedVolume(grid, [{ ...probeLayers[0], color: [1, 1, 1] }]);
assert.equal(volume.length, nx * ny * nz * 6 * 4);
const slab = nx * ny * nz, up = (2 * slab + probeAt([0, 0.9, -2.4])) * 4;
assert.ok(Math.abs(DataUtils.fromHalfFloat(volume[up]) - below[2]) / below[2] < 0.01, 'volume: +Y slab holds the up face');
console.log('bakeLed ok');
