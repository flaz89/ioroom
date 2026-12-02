import { bakeTexels, finishBoth, mergeRows } from './bakeAo.js';
import { bakeLedProbes, bakeLedTexels, finishLed, finishLedProbes } from './bakeLed.js';
import { occluders } from './bakeAo.js';

/*
* AO bake off the main thread (bakeAo.js), driven by aoBaker.js:
* - { type: 'texels', size, faces, rowOffset, rowStride } -> { values, valuesOpen, covered } (this worker's rows)
* - { type: 'finish', size, parts } -> { ao, aoOpen } (the workers' rows merged, then blur + border fill of both)
* - { type: 'ledTexels', size, faces, emitters, rowOffset, rowStride } / { type: 'ledFinish', size, parts }: the
*   LED strips' baked light (bakeLed.js), driven by ledBaker.js
* Results are transferred, not copied.
*/
self.onmessage = ({ data }) => {
    if (data.type === 'ledTexels') {
        const { bvh } = occluders(data.faces);
        const surface = bakeLedTexels(data.size, data.faces, data.emitters, { rowOffset: data.rowOffset, rowStride: data.rowStride }, bvh);
        const probes = bakeLedProbes(data.grid, data.faces, data.emitters, { sliceOffset: data.rowOffset, sliceStride: data.rowStride }, bvh);
        self.postMessage({ surface, probes }, [surface, probes].flatMap((part) => [part.texels?.buffer ?? part.probes.buffer, ...part.values.map((values) => values.buffer)]));
    } else if (data.type === 'ledFinish') {
        const surface = finishLed(data.size, data.parts.map((part) => part.surface));
        const probes = finishLedProbes(data.grid, data.parts.map((part) => part.probes));
        // one result per emitter: its lightmap layer, plus its probe layer
        const result = surface.map((layer, e) => ({ ...layer, probes: probes[e] }));
        self.postMessage(result, result.flatMap((layer) => [layer.index.buffer, layer.value.buffer, layer.probes.index.buffer, layer.probes.value.buffer]));
    } else if (data.type === 'texels') {
        const part = bakeTexels(data.size, data.faces, { rowOffset: data.rowOffset, rowStride: data.rowStride });
        self.postMessage(part, [part.values.buffer, part.valuesOpen.buffer, part.covered.buffer]);
    } else {
        const result = finishBoth(data.size, mergeRows(data.size, data.parts));
        self.postMessage(result, [result.ao.buffer, result.aoOpen.buffer]);
    }
};
