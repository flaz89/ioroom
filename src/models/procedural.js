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

export function proceduralGeometry(data) {
    if (data.type === 'plate') return plateGeometry(data.commands, data.sockets);
    if (data.type === 'led') return ledGeometry(data.length);
    return null;
}
