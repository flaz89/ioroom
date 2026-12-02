import { bakeInput } from './bakeAo.js';

/*
* Room AO bake in Web Workers (aoWorker.js), IN PARALLEL: WORKERS workers take interleaved rows of the atlas
* (bakeTexels), then one of them blurs and fills the merged result (finishAo). The rays are the whole cost, so the
* time drops about with the number of cores.
* One bake at a time per kind (AO, LED): a request for ANOTHER plan level (the plan changed again) TERMINATES the running one (a bake
* is seconds on a Quest: no point finishing an outdated one) and its promise resolves to null; a request for the
* SAME level gets the running bake's promise (entering VR mid-bake remounts the room: the bake goes on).
* bakeRoomAo(atlas, ceilings, level) -> Promise<{ ao, aoOpen } | null> (aoAtlas.js result, which of its faces are
* ceilings and the level they come from in; the atlas' AO texels with and without the ceilings out: bakeAo.js).
*/
// a core is left to the page (rendering, React); the Quest 2's browser reports 8
const WORKERS = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));

const running = { ao: null, led: null }; // { key, promise, cancel } per kind of bake

export const bakeRoomAo = (atlas, ceilings, level) => bake('ao', level, atlas.size,
    () => ({ type: 'texels', faces: bakeInput(atlas.geometries, ceilings) }), 'finish',
    (part) => [part.values.buffer, part.valuesOpen.buffer, part.covered.buffer]);

// The LED strips' light (bakeLed.js; emitters = ledEmitter of the strips to bake), the atlas' uv1 at `size` px
// (bakeLed.js ledAtlasSize) and the furniture probe grid (ledProbeGrid), same workers; key = the strips' keys
// (Room.jsx) -> Promise<[{ index, value, max, probes: { index, value, max } } per emitter] | null>
export const bakeRoomLed = (atlas, size, grid, emitters, key) => bake('led', key, size,
    () => ({ type: 'ledTexels', faces: bakeInput(atlas.geometries), emitters, grid }), 'ledFinish',
    (part) => [part.surface.texels.buffer, part.probes.probes.buffer, ...part.surface.values.map((values) => values.buffer),
        ...part.probes.values.map((values) => values.buffer)], { grid });

function bake(kind, key, size, texelsMessage, finishType, partBuffers, finishExtra = {}) {
    if (running[kind]?.key === key) return running[kind].promise;
    running[kind]?.cancel();
    const workers = Array.from({ length: WORKERS }, () => new Worker(new URL('./aoWorker.js', import.meta.url), { type: 'module' }));
    const ask = (worker, message, transfer) => new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => resolve(data);
        worker.onerror = reject;
        worker.postMessage(message, transfer);
    });
    const stop = () => workers.forEach((worker) => worker.terminate());

    let canceled = false;
    const current = { key };
    current.promise = new Promise((resolve) => {
        current.cancel = () => { canceled = true; stop(); resolve(null); };
        // copies (structured clone): the arrays stay with the geometries the scene draws
        const message = texelsMessage();
        Promise.all(workers.map((worker, rowOffset) => ask(worker, { ...message, size, rowOffset, rowStride: WORKERS })))
            // merged and finished in a worker too: a loop over millions of texels would hitch the page
            .then((parts) => ask(workers[0], { type: finishType, size, parts, ...finishExtra }, parts.flatMap(partBuffers)))
            .then((result) => { if (!canceled) resolve(result); })
            .catch((error) => {
                if (canceled) return;
                console.error(`${kind} bake failed`, error);
                resolve(null);
            })
            .finally(() => {
                if (canceled) return;
                stop();
                if (running[kind] === current) running[kind] = null;
            });
    });
    running[kind] = current;
    return current.promise;
}
