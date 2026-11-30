import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
* PROCEDURAL WALL PLATE (Italian modular series, BTicino Living Now look), no GLB: instance
* { type: 'plate', commands, sockets, finish }. A command (switch key) takes 1 module, a Schuko socket 2; the
* smallest standard plate that fits (3, 4 or 7 modules) is used. Free modules first WIDEN the keys when they
* split evenly among them (Living Now keys come 1, 2 and 3 modules wide: 1 command = one 3-module key), the
* rest is closed by blank covers split on both sides (flat, plate colored, a bit recessed: never like a key). Every command is its own switch in the virtual wiring (wiring/lines.js): wiring id
* `<object id>#<key>` (keyWiringId), so a 2-gang plate drives two lines.
* Geometry space like a catalog GLB (loadModel.mergeParts): meters, origin at the center of the base, back
* on the wall at z = -depth / 2, front towards +Z (on a wall surfaceDrag turns +Z towards the room).
* Check: node src/models/plate.check.mjs
*/
export const MODULE = 0.0225;       // width of one module
const WINDOW_H = 0.045;             // height of the modules window
export const HEIGHT = 0.081;               // plate height; width = modules * MODULE + MARGIN
const MARGIN = 0.050;
const PLATE_T = 0.008;              // plate thickness (from the wall)
const KEY_OUT = 0.0003;             // Living Now keys are flush with the plate
const GAP = 0.0006;                 // between keys
const RECESS = 0.006;               // depth of the Schuko recess
export const DEPTH = PLATE_T + KEY_OUT;
export const PLATE_SIZES = [3, 4, 7];
export const MAX_MODULES = PLATE_SIZES[PLATE_SIZES.length - 1];
const MAX_KEY_MODULES = 3;          // widest Living Now key
const BLANK_IN = 0.002;             // blank covers sit this much below the plate face

// Living Now colors (tints of the plate and the keys)
export const PLATE_FINISHES = {
    white: { label: 'White', plate: '#f2f2ef', keys: '#f4f4f1' },
    sand: { label: 'Sand', plate: '#cfc6b6', keys: '#d6cebf' },
    black: { label: 'Black', plate: '#2a2a2b', keys: '#303031' }
};
export const DEFAULT_PLATE = { commands: 1, sockets: 0, finish: 'white' };

export const plateFits = (commands, sockets) => Number.isInteger(commands) && Number.isInteger(sockets)
    && commands >= 0 && sockets >= 0 && commands + 2 * sockets >= 1 && commands + 2 * sockets <= MAX_MODULES;

// { modules, width, height, depth, slots: [{ kind: 'command' | 'socket' | 'blank', key?, x0, x1 }] }, null if it does not fit
export function plateLayout(commands, sockets) {
    if (!plateFits(commands, sockets)) return null;
    const used = commands + 2 * sockets;
    const modules = PLATE_SIZES.find((size) => size >= used);
    let free = modules - used;
    // wider keys: the free modules split evenly among the commands, up to MAX_KEY_MODULES each
    const extra = commands > 0 && free % commands === 0 ? Math.min(free / commands, MAX_KEY_MODULES - 1) : 0;
    free -= extra * commands;
    const kinds = [...Array(free >> 1).fill('blank'), ...Array(commands).fill('command'), ...Array(sockets).fill('socket'), ...Array(free - (free >> 1)).fill('blank')];
    const span = { blank: 1, command: 1 + extra, socket: 2 };
    let x = -modules * MODULE / 2;
    let key = 0;
    const slots = kinds.map((kind) => {
        const x0 = x;
        x += span[kind] * MODULE;
        return kind === 'command' ? { kind, key: key++, x0, x1: x } : { kind, x0, x1: x };
    });
    return { modules, width: modules * MODULE + MARGIN, height: HEIGHT, depth: DEPTH, slots };
}

// Command key under a local x (geometry space), null elsewhere (plate, sockets, blanks)
export function keyAt(layout, x) {
    return layout?.slots.find((slot) => slot.kind === 'command' && x >= slot.x0 && x < slot.x1)?.key ?? null;
}

export const keyWiringId = (objectId, key) => `${objectId}#${key}`;

// ---- geometry: one BufferGeometry, a group per material (plate, keys, metal, holes) ----

const BACK = -DEPTH / 2;            // z of the wall side
const CENTER_Y = HEIGHT / 2;

function rect(shape, x0, y0, x1, y1) {
    shape.moveTo(x0, y0); shape.lineTo(x1, y0); shape.lineTo(x1, y1); shape.lineTo(x0, y1); shape.lineTo(x0, y0);
    return shape;
}
function roundedRect(w, h, r) {
    const s = new THREE.Shape();
    const x = -w / 2, y = -h / 2;
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
    return s;
}
const circle = (x, y, r) => new THREE.Path().absarc(x, y, r, 0, Math.PI * 2, true);

// extruded shape from z0 to z1 (shape in plate xy around its center), moved to x / plate center
function extrude(shape, z0, z1, x = 0) {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false, curveSegments: 24 });
    return geometry.translate(x, CENTER_Y, z0);
}
const box = (w, h, z0, z1, x, y = CENTER_Y) => new THREE.BoxGeometry(w, h, z1 - z0).translate(x, y, (z0 + z1) / 2).toNonIndexed();

const geometries = new Map(); // "commands:sockets" -> geometry, shared by every plate like that
export function plateGeometry(commands, sockets) {
    const id = `${commands}:${sockets}`;
    if (geometries.has(id)) return geometries.get(id);
    const layout = plateLayout(commands, sockets) ?? plateLayout(1, 0);
    const front = BACK + PLATE_T;
    const keyFront = front + KEY_OUT;
    const win = layout.modules * MODULE;
    const parts = { plate: [], keys: [], metal: [], holes: [] };

    const plate = roundedRect(layout.width, HEIGHT, 0.003);
    plate.holes.push(rect(new THREE.Path(), -win / 2, -WINDOW_H / 2, win / 2, WINDOW_H / 2));
    parts.plate.push(extrude(plate, BACK, front));

    for (const slot of layout.slots) {
        const w = slot.x1 - slot.x0 - GAP;
        const cx = (slot.x0 + slot.x1) / 2;
        if (slot.kind === 'command') {
            parts.keys.push(box(w, WINDOW_H - GAP, BACK + 0.002, keyFront, cx));
            continue;
        }
        if (slot.kind === 'blank') {
            parts.plate.push(box(w, WINDOW_H - GAP, BACK + 0.002, front - BLANK_IN, cx));
            continue;
        }
        // Schuko: face with the round recess, its floor with the two pin holes, earth clips top and bottom
        const face = rect(new THREE.Shape(), -w / 2, -(WINDOW_H - GAP) / 2, w / 2, (WINDOW_H - GAP) / 2);
        face.holes.push(circle(0, 0, 0.0195));
        parts.keys.push(extrude(face, keyFront - RECESS, keyFront, cx));
        const floor = new THREE.Shape().absarc(0, 0, 0.0196, 0, Math.PI * 2, false);
        floor.holes.push(circle(-0.0095, 0, 0.0026), circle(0.0095, 0, 0.0026));
        parts.keys.push(new THREE.ShapeGeometry(floor, 24).translate(cx, CENTER_Y, keyFront - RECESS).toNonIndexed());
        for (const dx of [-0.0095, 0.0095]) {
            parts.holes.push(new THREE.CircleGeometry(0.0026, 16).translate(cx + dx, CENTER_Y, keyFront - RECESS - 0.002).toNonIndexed());
        }
        for (const dy of [-0.0185, 0.0185]) parts.metal.push(box(0.008, 0.0015, keyFront - RECESS, keyFront - 0.0005, cx, CENTER_Y + dy));
    }
    const merged = ['plate', 'keys', 'metal', 'holes'].map((name) => {
        const list = parts[name].map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry));
        return list.length > 0 ? mergeGeometries(list) : box(0, 0, 0, 0, 0); // empty group keeps the material order
    });
    const geometry = mergeGeometries(merged, true);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    geometries.set(id, geometry);
    return geometry;
}

const materials = new Map(); // finish -> [plate, keys, metal, holes], shared
export function plateMaterials(finish) {
    const colors = PLATE_FINISHES[finish] ?? PLATE_FINISHES.white;
    if (!materials.has(colors)) {
        materials.set(colors, [
            new THREE.MeshStandardMaterial({ name: 'Plate', color: colors.plate, roughness: 0.35 }),
            new THREE.MeshStandardMaterial({ name: 'Keys', color: colors.keys, roughness: 0.45 }),
            new THREE.MeshStandardMaterial({ name: 'Metal', color: '#b4b6ba', roughness: 0.3, metalness: 1 }),
            new THREE.MeshStandardMaterial({ name: 'Holes', color: '#050505', roughness: 0.9 })
        ]);
    }
    return materials.get(colors);
}
