import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
* PROCEDURAL LED STRIP, no GLB: instance { type: 'led', length (meters), kelvin (color temperature) }. An aluminium profile with an opal
* diffuser, LENGTH chosen by the user (product card). A LIGHT in the virtual wiring (wiring/lines.js): it
* glows when its line (or itself, out of any line) is on.
* Geometry space like the wall plate (models/plate.js): length along X, centered, base on y = 0, back on the
* wall at z = -depth / 2, diffuser towards +Z (on a wall surfaceDrag turns +Z towards the room).
* Check: node src/models/ledStrip.check.mjs
*/
export const LED_HEIGHT = 0.017;        // profile, across the strip
export const LED_DEPTH = 0.007;         // profile, out of the wall
export const LED_LENGTH = { min: 0.1, max: 10, default: 1 };
const DIFFUSER_INSET = 0.0015;          // aluminium edge around the diffuser
const DIFFUSER_OUT = 0.0008;            // diffuser above the profile front
// Color temperature of LED strips (K, slider in the card); old strips without one are DEFAULT_KELVIN
export const LED_KELVIN = { min: 1800, max: 10000, step: 100 };
export const DEFAULT_KELVIN = 3000;

// Kelvin from the slider / data: clamped, on the step (bounds the lit materials cache), null when not a number
export function ledKelvin(value) {
    const kelvin = Number(value);
    if (!Number.isFinite(kelvin)) return null;
    const { min, max, step } = LED_KELVIN;
    return Math.min(max, Math.max(min, Math.round(kelvin / step) * step));
}

// Color of a black body at `kelvin` as '#rrggbb' (Tanner Helland's fit, good from 1000 to 40000 K)
export function kelvinColor(kelvin = DEFAULT_KELVIN) {
    const t = Math.min(400, Math.max(10, kelvin / 100));
    const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
    const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    const hex = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
    return `#${hex(r)}${hex(g)}${hex(b)}`;
}

// Length in meters from what the user typed / asked, null when it is not a number; clamped, mm precision
export function ledLength(value) {
    const meters = Number(value);
    if (!Number.isFinite(meters)) return null;
    return Math.round(Math.min(LED_LENGTH.max, Math.max(LED_LENGTH.min, meters)) * 1000) / 1000;
}

const geometries = new Map(); // length -> geometry, shared by every strip that long
export function ledGeometry(length) {
    const size = ledLength(length) ?? LED_LENGTH.default;
    if (geometries.has(size)) return geometries.get(size);
    const back = -LED_DEPTH / 2;
    const front = LED_DEPTH / 2 - DIFFUSER_OUT;
    const profile = new THREE.BoxGeometry(size, LED_HEIGHT, front - back).translate(0, LED_HEIGHT / 2, (back + front) / 2);
    const diffuser = new THREE.BoxGeometry(size - 2 * DIFFUSER_INSET, LED_HEIGHT - 2 * DIFFUSER_INSET, DIFFUSER_OUT * 2)
        .translate(0, LED_HEIGHT / 2, front);
    const geometry = mergeGeometries([profile, diffuser], true); // group 0 profile, 1 diffuser
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    geometries.set(size, geometry);
    return geometry;
}

// The strip's AREA light (three RectAreaLight, SingleObject.jsx): the diffuser's size, just in front of it,
// turned to shine along +Z (a RectAreaLight shines along its own -Z). Luminance: a calibration knob, the same
// at any length (a 2 m strip gives twice the light of a 1 m one).
export const LED_AREA_INTENSITY = 200;
export function ledLightArea(length) {
    const size = ledLength(length) ?? LED_LENGTH.default;
    return {
        width: size - 2 * DIFFUSER_INSET,
        height: LED_HEIGHT - 2 * DIFFUSER_INSET,
        position: [0, LED_HEIGHT / 2, LED_DEPTH / 2 + 0.001],
        rotation: [0, Math.PI, 0]
    };
}

const profile = new THREE.MeshStandardMaterial({ name: 'Profile', color: '#c9ccd0', roughness: 0.35, metalness: 1 });
const off = [profile, new THREE.MeshStandardMaterial({ name: 'Diffuser', color: '#f2f0ea', roughness: 0.6 })];
const lit = new Map(); // kelvin -> materials of a strip that is on
// lit: the opal diffuser glows in the strip's color (tone mapped to almost white, tinted at the edges)
export function ledMaterials(on, kelvin = DEFAULT_KELVIN) {
    if (!on) return off;
    if (!lit.has(kelvin)) {
        lit.set(kelvin, [profile, new THREE.MeshStandardMaterial({ name: 'Diffuser', color: '#fff6e8', roughness: 0.6, emissive: kelvinColor(kelvin), emissiveIntensity: 8 })]);
    }
    return lit.get(kelvin);
}
