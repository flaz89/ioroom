import { DoubleSide, Euler, Quaternion, Ray, Vector3 } from 'three';
import { forEachTexel, occluders, smoothTexels } from './bakeAo.js';
import { LED_DEPTH, LED_HEIGHT, LED_LENGTH, ledLength } from '../../../../models/ledStrip.js';

/*
* BAKED LIGHT of the LED strips on the room (XR: the Quest cannot afford their area lights, LedAreaLights.jsx).
* Same uv1 layout as the AO atlas (aoAtlas.js) but LED_ATLAS_SCALE times finer (ledAtlasSize: the uv are 0..1,
* only the pixel count changes), same texel walk (bakeAo.js forEachTexel), same workers (aoWorker.js).
* Pure (no DOM): Node check bakeLed.check.mjs.
*
* Each strip is a lambertian emitter as long as its diffuser: for every texel, samples along the strip (count
* from its length, jittered per texel) add cos(receiver) * cos(emitter) / d^2 * (area / samples) when the segment
* texel -> sample is free (a ray against the room's BVH: walls, ceilings, roof; never furniture or doors).
* So the light comes from the WHOLE strip, with soft shadows of the room itself, and nothing behind the strip.
* Value = irradiance per unit of luminance: x the strip's luminance and color = three's light map irradiance.
* Every strip is baked ON ITS OWN (white, unit luminance): switching, recoloring or adding one never re-bakes the
* others; ledComposite.js sums them with their colors.
*
* ledEmitter(instance) -> { center, axis, normal, length, area } (board space) of a { type: 'led' } instance.
* bakeLedTexels(size, faces, emitters, { rowOffset, rowStride }) -> { texels: Uint32Array, values: [Float32Array] }
*   (this worker's covered texels and, per emitter, their values in the same order)
* finishLed(size, parts) -> [{ index: Uint32Array, value: Uint16Array, max }] per emitter: the workers' rows merged,
*   smoothed (bakeAo.js smoothTexels) and kept SPARSE (only lit texels) with 16 bits of sqrt(value / max).
*/
export const LED_ATLAS_SCALE = 4;           // LED texels per AO texel side (AO 10 cm -> 2.5 cm)
export const LED_MAX_SIZE = 2048;           // px: the composite is a half float RGBA texture (32 MB at 2048)
export const LED_LIGHT_RANGE = 8;           // m: texels farther from a strip get none of its light
const RANGE_FADE = 2;                       // m: ...fading out over the last meters (a hard cut drew an arc)
const SAMPLE_SPACING = 0.1;                 // m between samples along a strip
const MIN_SAMPLES = 6, MAX_SAMPLES = 48;
const MIN_DISTANCE2 = 0.05 * 0.05;          // m^2: no infinite peak on a texel touching the strip
const SHADOW_MARGIN = 0.01;                 // m: the visibility ray stops this short of the strip
const KEEP = 1e-4;                          // fraction of a strip's max under which a texel is dropped

export const ledAtlasSize = (aoSize) => Math.min(LED_MAX_SIZE, aoSize * LED_ATLAS_SCALE);

const _q = new Vector3(), _l = new Vector3(), _c = new Vector3();
const _ray = new Ray();

export function ledEmitter(instance) {
    const length = ledLength(instance.length) ?? LED_LENGTH.default;
    const rotation = new Quaternion().setFromEuler(new Euler(...(instance.rotation ?? [0, 0, 0])));
    // the area light's rectangle (ledStrip.js ledLightArea): centered on the diffuser, facing +Z of the strip
    const center = new Vector3(0, LED_HEIGHT / 2, LED_DEPTH / 2 + 0.001).applyQuaternion(rotation).add(new Vector3(...instance.position));
    return {
        center: center.toArray(),
        axis: new Vector3(1, 0, 0).applyQuaternion(rotation).toArray(),
        normal: new Vector3(0, 0, 1).applyQuaternion(rotation).toArray(),
        length,
        area: length * (LED_HEIGHT - 0.003)
    };
}

export function bakeLedTexels(size, faces, emitters, { rowOffset = 0, rowStride = 1 } = {}, bvh = occluders(faces).bvh) {
    const covered = new Uint8Array(size * size);
    const texels = [];
    const values = emitters.map(() => []);
    const strips = emitters.map(prepare);
    forEachTexel(size, faces, covered, { rowOffset, rowStride }, (texel, p, n) => {
        texels.push(texel);
        const jitter = jitterOf(texel);
        strips.forEach((strip, e) => {
            values[e].push(stripLight(strip, p, n, jitter, bvh));
        });
    });
    return { texels: Uint32Array.from(texels), values: values.map((list) => Float32Array.from(list)) };
}

const prepare = (emitter) => ({
    ...emitter,
    center: new Vector3(...emitter.center),
    axis: new Vector3(...emitter.axis),
    normal: new Vector3(...emitter.normal),
    samples: Math.min(MAX_SAMPLES, Math.max(MIN_SAMPLES, Math.ceil(emitter.length / SAMPLE_SPACING))),
    reach: LED_LIGHT_RANGE + emitter.length / 2
});

const jitterOf = (index) => ((Math.imul(index, 2654435761) >>> 0) % 1024) / 1024;

function stripLight(strip, p, n, jitter, bvh) {
    const distance = _c.subVectors(p, strip.center).length();
    if (distance > strip.reach) return 0;
    if (_c.dot(strip.normal) < -0.01) return 0; // behind the strip: never lit (the wall it hangs on)
    let sum = 0;
    for (let k = 0; k < strip.samples; k++) {
        const along = ((k + jitter) / strip.samples - 0.5) * strip.length;
        _q.copy(strip.center).addScaledVector(strip.axis, along);
        _l.subVectors(_q, p);
        const d = _l.length();
        if (d < 1e-6) continue;
        const cosReceiver = n.dot(_l) / d;
        const cosEmitter = -strip.normal.dot(_l) / d;
        if (cosReceiver <= 0 || cosEmitter <= 0) continue;
        _ray.origin.copy(p);
        _ray.direction.copy(_l).divideScalar(d);
        if (d > SHADOW_MARGIN * 2 && bvh.raycastFirst(_ray, DoubleSide, 0, d - SHADOW_MARGIN)) continue;
        sum += (cosReceiver * cosEmitter) / Math.max(MIN_DISTANCE2, d * d);
    }
    const fade = Math.min(1, (strip.reach - distance) / RANGE_FADE);
    return (sum * strip.area * fade * fade * (3 - 2 * fade)) / strip.samples;
}

export function finishLed(size, parts) {
    const count = parts[0]?.values.length ?? 0;
    const covered = new Uint8Array(size * size);
    for (const part of parts) for (const texel of part.texels) covered[texel] = 1;
    const merged = new Float32Array(size * size);
    return Array.from({ length: count }, (_, e) => {
        merged.fill(0);
        for (const part of parts) part.texels.forEach((texel, i) => { merged[texel] = part.values[e][i]; });
        const smoothed = smoothTexels(size, merged, covered);
        let max = 0;
        for (let i = 0; i < smoothed.length; i++) if (smoothed[i] > max) max = smoothed[i];
        const index = [], value = [];
        for (let i = 0; i < smoothed.length; i++) {
            if (!(smoothed[i] > max * KEEP)) continue;
            index.push(i);
            value.push(Math.round(Math.sqrt(smoothed[i] / max) * 65535));
        }
        return { index: Uint32Array.from(index), value: Uint16Array.from(value), max };
    });
}

/*
* PROBE GRID for the furniture (ledVolume.js reads it in their shader: they have no lightmap space of their own).
* ledProbeGrid(faces) -> { min, cell, dims: [nx, ny, nz] }: probes every PROBE_CELL over the room's faces bounds
*   (cell grown past MAX_PROBES), probe (i, j, k) at min + (i, j, k) * cell, index i + nx * (j + ny * k).
* bakeLedProbes(grid, faces, emitters, { sliceOffset, sliceStride }) -> { probes: Uint32Array, values: [Float32Array] }
*   this worker's probes (k slices interleaved) and per emitter 6 values each: an AMBIENT CUBE, the irradiance on
*   a surface facing +X, -X, +Y, -Y, +Z, -Z (the shader blends them with the squared normal: directional, so a
*   countertop under a strip gets light and its front does not). Visibility against the room only (ponytail:
*   furniture does not shade the probes; add its triangles to the BVH if a cabinet leaks light).
* finishLedProbes(grid, parts) -> [{ index, value (6 per probe), max }] per emitter, sparse like finishLed.
*/
export const PROBE_CELL = 0.12;   // m
const MAX_PROBES = 250000;
export const PROBE_FACES = 6;

export function ledProbeGrid(faces) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const { position } of faces) {
        for (let i = 0; i < position.length; i += 3) {
            for (let a = 0; a < 3; a++) {
                min[a] = Math.min(min[a], position[i + a]);
                max[a] = Math.max(max[a], position[i + a]);
            }
        }
    }
    const extent = max.map((v, a) => Math.max(0.01, v - min[a]));
    const cell = Math.max(PROBE_CELL, Math.cbrt((extent[0] * extent[1] * extent[2]) / MAX_PROBES));
    return { min, cell, dims: extent.map((e) => Math.ceil(e / cell) + 1) };
}

const _p = new Vector3();
export function bakeLedProbes(grid, faces, emitters, { sliceOffset = 0, sliceStride = 1 } = {}, bvh = occluders(faces).bvh) {
    const [nx, ny, nz] = grid.dims;
    const strips = emitters.map(prepare);
    const probes = [];
    const values = emitters.map(() => []);
    const cube = new Float32Array(PROBE_FACES);
    for (let k = sliceOffset; k < nz; k += sliceStride) {
        for (let j = 0; j < ny; j++) {
            for (let i = 0; i < nx; i++) {
                const index = i + nx * (j + ny * k);
                probes.push(index);
                _p.set(grid.min[0] + i * grid.cell, grid.min[1] + j * grid.cell, grid.min[2] + k * grid.cell);
                strips.forEach((strip, e) => {
                    probeLight(strip, _p, jitterOf(index), bvh, cube);
                    values[e].push(...cube);
                });
            }
        }
    }
    return { probes: Uint32Array.from(probes), values: values.map((list) => Float32Array.from(list)) };
}

// cube[f] = irradiance on a surface at p facing face f (+X, -X, +Y, -Y, +Z, -Z)
function probeLight(strip, p, jitter, bvh, cube) {
    cube.fill(0);
    const distance = _c.subVectors(p, strip.center).length();
    if (distance > strip.reach || _c.dot(strip.normal) < 0) return;
    const fade = Math.min(1, (strip.reach - distance) / RANGE_FADE);
    const scale = (strip.area * fade * fade * (3 - 2 * fade)) / strip.samples;
    for (let k = 0; k < strip.samples; k++) {
        const along = ((k + jitter) / strip.samples - 0.5) * strip.length;
        _q.copy(strip.center).addScaledVector(strip.axis, along);
        _l.subVectors(_q, p);
        const d = _l.length();
        if (d < 1e-6) continue;
        const cosEmitter = -strip.normal.dot(_l) / d;
        if (cosEmitter <= 0) continue;
        _ray.origin.copy(p);
        _ray.direction.copy(_l).divideScalar(d);
        if (d > SHADOW_MARGIN * 2 && bvh.raycastFirst(_ray, DoubleSide, 0, d - SHADOW_MARGIN)) continue;
        const c = (cosEmitter / Math.max(MIN_DISTANCE2, d * d)) * scale;
        const { x, y, z } = _ray.direction;
        cube[x > 0 ? 0 : 1] += c * Math.abs(x);
        cube[y > 0 ? 2 : 3] += c * Math.abs(y);
        cube[z > 0 ? 4 : 5] += c * Math.abs(z);
    }
}

export function finishLedProbes(grid, parts) {
    const count = parts[0]?.values.length ?? 0;
    return Array.from({ length: count }, (_, e) => {
        let max = 0;
        for (const part of parts) for (const v of part.values[e]) if (v > max) max = v;
        const index = [], value = [];
        for (const part of parts) {
            part.probes.forEach((probe, i) => {
                const cube = part.values[e].subarray(i * PROBE_FACES, (i + 1) * PROBE_FACES);
                if (!cube.some((v) => v > max * KEEP)) return;
                index.push(probe);
                cube.forEach((v) => value.push(Math.round(Math.sqrt(v / max) * 65535)));
            });
        }
        return { index: Uint32Array.from(index), value: Uint16Array.from(value), max };
    });
}
