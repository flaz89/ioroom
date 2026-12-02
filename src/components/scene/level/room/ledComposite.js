import { DataUtils } from 'three';

/*
* The LED strips' baked layers (bakeLed.js finishLed: sparse, one per strip, white) summed with their colors
* into ONE light map: RGBA half floats (alpha unused), size x size, the layout of the LED atlas.
* layers: [{ index, value, max, color: [r, g, b] }] (color = linear color x luminance, [0, 0, 0] = off).
* Pure: runs in ledCompositeWorker.js, checked by bakeLed.check.mjs.
*/
export function compositeLed(size, layers) {
    const rgb = new Float32Array(size * size * 3);
    for (const { index, value, max, color: [r, g, b] } of layers) {
        if (r === 0 && g === 0 && b === 0) continue;
        const k = max / (65535 * 65535);
        for (let i = 0; i < index.length; i++) {
            const v = value[i] * value[i] * k;
            const j = index[i] * 3;
            rgb[j] += v * r; rgb[j + 1] += v * g; rgb[j + 2] += v * b;
        }
    }
    return toHalfRgba(rgb);
}

/*
* The probe layers (bakeLed.js finishLedProbes: 6 ambient cube values per probe) summed the same way into ONE
* 3D texture, RGBA half floats, nx x ny x (6 nz): the 6 faces (+X, -X, +Y, -Y, +Z, -Z) stacked along z, face f
* in slices f * nz .. f * nz + nz - 1 (the shader clamps inside a slab: filtering never mixes two faces).
* layers: [{ index, value, max, color }] like compositeLed.
*/
export function compositeLedVolume({ dims: [nx, ny, nz] }, layers) {
    const slab = nx * ny * nz;
    const rgb = new Float32Array(slab * 6 * 3);
    for (const { index, value, max, color: [r, g, b] } of layers) {
        if (r === 0 && g === 0 && b === 0) continue;
        const k = max / (65535 * 65535);
        for (let i = 0; i < index.length; i++) {
            for (let f = 0; f < 6; f++) {
                const u = value[i * 6 + f];
                if (u === 0) continue;
                const v = u * u * k;
                const j = (f * slab + index[i]) * 3;
                rgb[j] += v * r; rgb[j + 1] += v * g; rgb[j + 2] += v * b;
            }
        }
    }
    return toHalfRgba(rgb);
}

function toHalfRgba(rgb) {
    const out = new Uint16Array((rgb.length / 3) * 4);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
        if (rgb[i] === 0 && rgb[i + 1] === 0 && rgb[i + 2] === 0) continue;
        out[j] = DataUtils.toHalfFloat(rgb[i]);
        out[j + 1] = DataUtils.toHalfFloat(rgb[i + 1]);
        out[j + 2] = DataUtils.toHalfFloat(rgb[i + 2]);
    }
    return out;
}
