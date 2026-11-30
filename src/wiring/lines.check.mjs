// Check of the virtual wiring lines. Run: node src/wiring/lines.check.mjs
import assert from 'node:assert/strict';
import { joinLine, lightKey, lineOf, nextLineName, removeObjects, renameLine, toggleLight } from './lines.js';

// first light on a switch: a named line is born
let { lines } = toggleLight({}, 'sw1', 'l1', 'a');
assert.deepEqual(lines, { a: { id: 'a', name: 'Line 1', lights: ['l1'], switches: ['sw1'] } });
({ lines } = toggleLight(lines, 'sw1', 'l2', 'unused'));
assert.deepEqual(lines.a.lights, ['l1', 'l2']);
// click again = removed
({ lines } = toggleLight(lines, 'sw1', 'l2', 'unused'));
assert.deepEqual(lines.a.lights, ['l1']);
assert.equal(lightKey(lines, 'l1'), 'a');
assert.equal(lightKey(lines, 'lamp'), 'lamp'); // a light in no line is switched by itself

// second switch on the same light: conflict -> joins the line (two-way switch)
const { conflict } = toggleLight(lines, 'sw2', 'l1', 'b');
assert.equal(conflict.id, 'a');
lines = joinLine(lines, 'sw2', 'a');
assert.deepEqual(lines.a.switches, ['sw1', 'sw2']);
assert.equal(lineOf(lines, 'sw2').id, 'a');

// a switch with its own line moving to another one: its old line disappears
({ lines } = toggleLight(lines, 'sw3', 'l3', 'c'));
assert.equal(nextLineName({ a: lines.a, c: lines.c }), 'Line 3');
lines = joinLine(lines, 'sw3', 'a');
assert.equal(lines.c, undefined);
assert.deepEqual(lines.a.switches, ['sw1', 'sw2', 'sw3']);

lines = renameLine(lines, 'a', '  Living room  ');
assert.equal(lines.a.name, 'Living room');
assert.equal(renameLine(lines, 'a', '   '), lines);

// deleting: a light leaves its line; the line disappears with its last switch
lines = removeObjects(lines, ['l1', 'sw1', 'sw2']);
assert.deepEqual(lines.a, { id: 'a', name: 'Living room', lights: [], switches: ['sw3'] });
assert.deepEqual(removeObjects(lines, ['sw3']), {});

// wall plate keys (`<plate id>#<key>`): deleting the plate frees all its keys, never a similar id
const keyed = { k: { id: 'k', name: 'K', lights: ['l'], switches: ['p#0', 'p2#0'] }, j: { id: 'j', name: 'J', lights: [], switches: ['p#1'] } };
assert.deepEqual(removeObjects(keyed, ['p']), { k: { id: 'k', name: 'K', lights: ['l'], switches: ['p2#0'] } });
assert.deepEqual(Object.keys(removeObjects(keyed, ['p#1'])), ['k']); // one key only (fewer commands)

// a device drives one line; the line's state is then the device's
import('./lines.js').then(({ bindDevice, isOn }) => {
    let wired = { x: { id: 'x', name: 'A', lights: ['l'], switches: ['s'] }, y: { id: 'y', name: 'B', lights: ['m'], switches: ['t'] } };
    wired = bindDevice(wired, 'x', 'dev:switch:0');
    assert.equal(wired.x.device, 'dev:switch:0');
    wired = bindDevice(wired, 'y', 'dev:switch:0'); // moved, not shared
    assert.equal(wired.x.device, undefined);
    assert.equal(wired.y.device, 'dev:switch:0');
    const iot = { values: { 'dev:switch:0': { value: { on: true } } } };
    assert.equal(isOn(wired, {}, iot, 'm'), true);
    assert.equal(isOn(wired, { y: false }, { values: {} }, 'm'), false);
    assert.equal(isOn(wired, { x: true }, iot, 'l'), true); // virtual line
    assert.equal(bindDevice(wired, 'y', null).y.device, undefined);
    console.log('OK');
});
