import { Color, DataTexture, HalfFloatType, LinearFilter, RGBAFormat } from 'three';
import { LED_AREA_INTENSITY, kelvinColor } from '../../../../models/ledStrip.js';
import { setLedVolume } from './ledVolume.js';

/*
* The LED strips' BAKED light in XR (bakeLed.js; on the Quest their area lights cost 16 FPS, 02/12): like roomAo.js,
* ONE light map texture for the session (half floats, uv1, the LED atlas size), used as `lightMap` by the "led"
* variant of the room materials (SurfaceMesh.jsx): three adds it to the indirect diffuse light, so the room AO
* darkens it a little in the corners. Shadows are the room's own, frozen at bake time; doors get none.
* Every strip has its own baked layer (white); ledCompositeWorker.js keeps them and sums them with each strip's
* color and on / off: switching, recoloring, adding or moving one strip never re-bakes the others, and the strip
* count never changes the headset's rendering cost (one texture lookup).
* The same composite fills the furniture's probe grid (ledVolume.js).
* Driven by Room.jsx: setLedLevel (new plan level, its atlas size and probe grid), addLedBakes (bake results), setLedStrips (every strip's key,
* kelvin, on). onLedShown(fn): called after a composite of the current level reaches the texture.
*/
export const ledLightTexture = new DataTexture(new Uint16Array(4), 1, 1, RGBAFormat, HalfFloatType);
ledLightTexture.channel = 1; // uv1
ledLightTexture.minFilter = ledLightTexture.magFilter = LinearFilter;
ledLightTexture.generateMipmaps = false;
ledLightTexture.needsUpdate = true;

let worker = null;
let level = null;          // plan level key of the layers
let shownLevel = null;     // plan level key of the texture's content
const baked = new Set();   // strip keys with a layer in the worker
let strips = [];           // [{ key, kelvin, on }]
let busy = false, dirty = false;
const listeners = new Set();

function post(message, transfer) {
    if (worker == null) {
        worker = new Worker(new URL('./ledCompositeWorker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }) => {
            busy = false;
            if (data.level === level) {
                if (ledLightTexture.image.width !== data.size) ledLightTexture.dispose();
                ledLightTexture.image = { data: data.data, width: data.size, height: data.size };
                ledLightTexture.needsUpdate = true;
                setLedVolume(data.grid, data.volume);
                shownLevel = level;
                listeners.forEach((fn) => fn());
            }
            if (dirty) composite();
        };
    }
    worker.postMessage(message, transfer);
}

export function setLedLevel(levelKey, size, grid) {
    if (levelKey === level) return;
    level = levelKey;
    baked.clear();
    post({ type: 'reset', level, size, grid });
}

export const hasLedBake = (key) => baked.has(key);
export const ledShownFor = (levelKey) => shownLevel === levelKey;
export function onLedShown(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

// bakes: [{ key, index, value, max }] (bakeLed.js finishLed + the strip's key), for plan level `levelKey`
export function addLedBakes(levelKey, bakes) {
    if (levelKey !== level) return;
    bakes.forEach((bake) => baked.add(bake.key));
    post({ type: 'add', level, bakes }, bakes.flatMap((bake) => [bake.index.buffer, bake.value.buffer]));
    composite();
}

export function setLedStrips(next) {
    strips = next;
    composite();
}

// one composite at a time; changes meanwhile ask for one more at the end (the last state wins)
const _color = new Color();
function composite() {
    if (level == null) return;
    if (busy) { dirty = true; return; }
    busy = true;
    dirty = false;
    post({
        type: 'composite',
        level,
        strips: strips.map((strip) => {
            if (!strip.on) return { key: strip.key, color: [0, 0, 0] };
            _color.set(kelvinColor(strip.kelvin)); // sRGB hex -> linear working color
            return { key: strip.key, color: [_color.r, _color.g, _color.b].map((c) => c * LED_AREA_INTENSITY) };
        })
    });
}
