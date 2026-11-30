// Check of the Shelly translator on the messages recorded from a real Shelly 1 Mini Gen4.
// Run: node server/src/iot/shelly.check.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shellyCommand, shellyUpdates } from './shelly.js';

const messages = readFileSync(new URL('../../iot-fixtures/shelly1minig4.jsonl', import.meta.url), 'utf8')
    .trim().split('\n').map((line) => JSON.parse(line));
const updates = messages.flatMap(shellyUpdates);

// full status at connect: the relay, off; nothing from ble / wifi / sys / input / energy counters
assert.deepEqual(shellyUpdates(messages[0]), [{ component: 'switch:0', capability: 'switch', value: { on: false } }]);
// then 4 presses of the wall switch and 6 changes from the web page: 1 + 10 relay updates, nothing else
assert.equal(updates.length, 11);
assert.ok(updates.every((u) => u.component === 'switch:0'));
assert.deepEqual(updates.at(-1).value, { on: false });
// RPC answers (id) are not updates
assert.deepEqual(shellyUpdates({ id: 1, result: { was_on: false } }), []);

assert.deepEqual(shellyCommand('switch:0', { on: true }, 7),
    { id: 7, src: 'ioroom', method: 'Switch.Set', params: { id: 0, on: true } });
assert.equal(shellyCommand('switch:0', { on: 'yes' }, 1), null);
assert.equal(shellyCommand('input:0', { on: true }, 1), null);
console.log('OK');
