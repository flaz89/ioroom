// node src/models/plate.check.mjs
import assert from 'node:assert/strict';
import { DEPTH, MODULE, keyAt, plateFits, plateGeometry, plateLayout } from './plate.js';

const kinds = (layout) => layout.slots.map((slot) => slot.kind).join(',');

// smallest standard plate, blanks split on both sides
assert.equal(plateLayout(1, 0).modules, 3);
assert.equal(kinds(plateLayout(1, 0)), 'command');               // one 3-module key
assert.equal(kinds(plateLayout(3, 0)), 'command,command,command');
assert.equal(kinds(plateLayout(2, 0)), 'command,command,blank'); // 1 free module does not split in 2
assert.equal(kinds(plateLayout(2, 2)), 'command,command,socket,socket,blank'); // 7 modules
assert.equal(kinds(plateLayout(4, 0)), 'command,command,command,command'); // 4 x 1
assert.equal(kinds(plateLayout(2, 1)), 'command,command,socket');
assert.equal(plateLayout(2, 1).modules, 4);
assert.equal(plateLayout(3, 1).modules, 7);
assert.equal(kinds(plateLayout(3, 1)), 'blank,command,command,command,socket,blank');
assert.equal(kinds(plateLayout(5, 1)), 'command,command,command,command,command,socket');
const wide = plateLayout(1, 0).slots[0];
assert.ok(Math.abs(wide.x1 - wide.x0 - 3 * MODULE) < 1e-9);
assert.equal(plateLayout(0, 1).modules, 3);
assert.ok(Math.abs(plateLayout(1, 0).width - 0.1175) < 1e-9);

// what does not fit
assert.equal(plateFits(0, 0), false);
assert.equal(plateFits(8, 0), false);
assert.equal(plateFits(1, 4), false);
assert.equal(plateFits(7, 0), true);
assert.equal(plateLayout(-1, 1), null);

// keys under the pointer
const two = plateLayout(2, 1); // command 0, command 1, socket
assert.equal(keyAt(two, -2 * MODULE + 0.001), 0);
assert.equal(keyAt(two, -MODULE + 0.001), 1);
assert.equal(keyAt(two, 0.01), null);          // socket
assert.equal(keyAt(plateLayout(1, 0), -MODULE), 0); // the wide key
assert.equal(keyAt(plateLayout(2, 0), MODULE), null); // blank
assert.equal(keyAt(null, 0), null);

// geometry: one group per material, base on y = 0, centered, as deep as the plate
const geometry = plateGeometry(2, 1);
assert.equal(geometry.groups.length, 4);
const { min, max } = geometry.boundingBox;
assert.ok(Math.abs(min.y) < 1e-6 && Math.abs(max.y - 0.081) < 1e-6);
assert.ok(Math.abs(min.x + 0.07) < 1e-6 && Math.abs(max.x - 0.07) < 1e-6);
assert.ok(Math.abs(max.z - min.z - DEPTH) < 1e-6 && Math.abs(max.z + min.z) < 1e-6);
assert.equal(plateGeometry(2, 1), geometry); // shared
assert.equal(plateGeometry(1, 0).groups.length, 4); // no socket: empty groups keep the material order

console.log('plate ok');
