import { compositeLed, compositeLedVolume } from './ledComposite.js';

/*
* Keeps the baked layer of every LED strip (bakeLed.js) and sums them into the light map on request
* (ledLight.js drives it), off the main thread: a sum over millions of texels would hitch the headset.
* - { type: 'reset', level, size, grid }: a new plan level (new atlas and probe grid), the layers are dropped
* - { type: 'add', level, bakes: [{ key, index, value, max, probes }] }
* - { type: 'composite', level, strips: [{ key, color }] } -> { level, size, data } (strips without a layer skipped) and the probe grid's 3D texture { volume };
*   layers of strips no longer in the list are dropped (moved or deleted strips)
*/
const layers = new Map();
let level = null, size = 0, grid = null;

self.onmessage = ({ data }) => {
    if (data.type === 'reset') {
        layers.clear();
        ({ level, size, grid } = data);
    } else if (data.level !== level) {
        return; // for an older plan level
    } else if (data.type === 'add') {
        data.bakes.forEach((bake) => layers.set(bake.key, bake));
    } else {
        const keys = new Set(data.strips.map((strip) => strip.key));
        for (const key of layers.keys()) if (!keys.has(key)) layers.delete(key);
        const used = data.strips.filter((strip) => layers.has(strip.key)).map((strip) => ({ ...layers.get(strip.key), color: strip.color }));
        const out = compositeLed(size, used);
        const volume = compositeLedVolume(grid, used.map((layer) => ({ ...layer.probes, color: layer.color })));
        self.postMessage({ level, size, data: out, grid, volume }, [out.buffer, volume.buffer]);
    }
};
