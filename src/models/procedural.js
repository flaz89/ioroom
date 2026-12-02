import { DEFAULT_PLATE, plateGeometry } from './plate';
import { DEFAULT_KELVIN, LED_LENGTH, ledGeometry } from './ledStrip';

/*
* Built-in PROCEDURAL pieces (models/grouping.js BUILT_INS): instance fields of a new one, and its geometry
* (shared, from the instance fields). null = not a procedural piece.
*/
export const PROCEDURAL_DEFAULTS = {
    plate: DEFAULT_PLATE,
    led: { length: LED_LENGTH.default, kelvin: DEFAULT_KELVIN }
};

// A new built-in dropped on a WALL (catalog drag): back on the wall, center at the pointer's height (never below
// the floor), front towards the room. hit = { point: [x, y, z], normal: [x, y, z] } of the wall, board space.
export function wallPlacement(type, { point, normal }) {
    const { min, max } = proceduralGeometry({ type, ...PROCEDURAL_DEFAULTS[type] }).boundingBox;
    const [x, y, z] = point, [nx, , nz] = normal;
    return { position: [x - nx * min.z, Math.max(0, y - (min.y + max.y) / 2), z - nz * min.z], yaw: Math.atan2(nx, nz) };
}

export function proceduralGeometry(data) {
    if (data.type === 'plate') return plateGeometry(data.commands, data.sockets);
    if (data.type === 'led') return ledGeometry(data.length);
    return null;
}
