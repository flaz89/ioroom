import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
* PROCEDURAL LED STRIP, no GLB: instance { type: 'led', length } (meters). An aluminium profile with an opal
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
const LED_COLOR = '#ffd9a0';            // 3000 K, same as the lamps' light (SingleObject LIGHT_COLOR)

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

// Where the strip's light source goes: in front of the diffuser, at mid length
export const ledLightPoint = [0, LED_HEIGHT / 2, LED_DEPTH / 2 + 0.02];

const profile = new THREE.MeshStandardMaterial({ name: 'Profile', color: '#c9ccd0', roughness: 0.35, metalness: 1 });
const materials = {
    off: [profile, new THREE.MeshStandardMaterial({ name: 'Diffuser', color: '#f2f0ea', roughness: 0.6 })],
    on: [profile, new THREE.MeshStandardMaterial({ name: 'Diffuser', color: '#fff6e8', roughness: 0.6, emissive: LED_COLOR, emissiveIntensity: 2 })]
};
export const ledMaterials = (on) => (on ? materials.on : materials.off);
