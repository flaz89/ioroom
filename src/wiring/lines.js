/*
* VIRTUAL WIRING (docs/plans/2026-11-27-feat-iot-devices-plan.md, "Impianto virtuale"): LINES = the lights that
* turn on together, with a name, commanded by one or more switches (two switches on the same line = a
* two-way switch). Pure functions on `lines` = { <id>: { id, name, lights: [objectId], switches: [objectId],
* device? } }. device = id of the real relay (IoT entity) driving the line: its state is the device's.
* Rules: a light is in ONE line, a switch commands ONE line, a line exists while it has a switch.
* On / off state lives apart (store `lightsOn`, outside the undo like open doors): key = line id, or the
* object id of a light that is in no line (a table lamp, switched from its card).
* Check: node src/wiring/lines.check.mjs
*/

export const lineOf = (lines, objectId) =>
    Object.values(lines).find((line) => line.lights.includes(objectId) || line.switches.includes(objectId)) ?? null;

// Key of the on / off state of a light (its line, or itself)
export const lightKey = (lines, objectId) => lineOf(lines, objectId)?.id ?? objectId;

// "Line 1", "Line 2"... the first number not taken
export function nextLineName(lines) {
    const taken = new Set(Object.values(lines).map((line) => line.name));
    let n = 1;
    while (taken.has(`Line ${n}`)) n += 1;
    return `Line ${n}`;
}

const without = (list, id) => list.filter((item) => item !== id);
const put = (lines, line) => ({ ...lines, [line.id]: line });

// Click on a light while linking lights to a switch:
// - light already on the switch's line -> removed from it;
// - light free -> added to the switch's line (created, named, if the switch has none);
// - light on ANOTHER line -> { conflict: <that line> }: the UI asks whether the switch joins it (joinLine).
// Returns { lines } or { conflict }.
export function toggleLight(lines, switchId, lightId, newId) {
    const own = lineOf(lines, switchId);
    const current = lineOf(lines, lightId);
    if (current && current === own) return { lines: put(lines, { ...own, lights: without(own.lights, lightId) }) };
    if (current) return { conflict: current };
    if (own) return { lines: put(lines, { ...own, lights: [...own.lights, lightId] }) };
    return { lines: put(lines, { id: newId, name: nextLineName(lines), lights: [lightId], switches: [switchId] }) };
}

// The switch moves to `lineId` (two-way switch); a line left without switches disappears
export function joinLine(lines, switchId, lineId) {
    const next = removeObjects(lines, [switchId]);
    const line = next[lineId];
    return line ? put(next, { ...line, switches: [...line.switches, switchId] }) : next;
}

// The line is driven by the IoT entity `entityId` (null = virtual again); an entity drives one line only
export function bindDevice(lines, lineId, entityId) {
    const next = {};
    for (const line of Object.values(lines)) {
        const { device, ...rest } = line;
        const own = line.id === lineId ? entityId : device === entityId ? null : device;
        next[line.id] = own ? { ...rest, device: own } : rest;
    }
    return next;
}

// Whether a light / switch is on: its line's device when it has one (iot = store iot), else the shared
// virtual state (lightsOn)
export function isOn(lines, lightsOn, iot, objectId) {
    const device = lineOf(lines, objectId)?.device;
    return device ? iot.values[device]?.value?.on === true : lightsOn[lightKey(lines, objectId)] === true;
}

export const renameLine = (lines, lineId, name) =>
    (lines[lineId] && name.trim() ? put(lines, { ...lines[lineId], name: name.trim().slice(0, 60) }) : lines);

// A wiring id belongs to one of the objects: the object itself or one key of it (`<object id>#<key>`,
// a wall plate's commands: models/plate.js)
export const ofObjects = (wiringId, ids) => ids.some((id) => wiringId === id || wiringId.startsWith(`${id}#`));

// Deleted objects (or plate keys) leave their lines; lines without switches disappear (their lights become free)
export function removeObjects(lines, ids) {
    const next = {};
    for (const line of Object.values(lines)) {
        const switches = line.switches.filter((id) => !ofObjects(id, ids));
        if (switches.length > 0) next[line.id] = { ...line, switches, lights: line.lights.filter((id) => !ids.includes(id)) };
    }
    return next;
}
