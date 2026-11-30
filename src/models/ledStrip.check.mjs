// node src/models/ledStrip.check.mjs
import assert from 'node:assert/strict';
import { LED_DEPTH, LED_HEIGHT, ledGeometry, ledLength } from './ledStrip.js';

// typed lengths: clamped, mm precision, nonsense refused
assert.equal(ledLength(1.2345), 1.235);
assert.equal(ledLength('2.5'), 2.5);
assert.equal(ledLength(0.01), 0.1);
assert.equal(ledLength(50), 10);
assert.equal(ledLength('abc'), null);
assert.equal(ledLength(undefined), null);

// geometry: as long as asked, centered, base on y = 0, as deep as the profile, profile + diffuser groups
const geometry = ledGeometry(2.4);
const { min, max } = geometry.boundingBox;
assert.ok(Math.abs(max.x - 1.2) < 1e-6 && Math.abs(min.x + 1.2) < 1e-6);
assert.ok(Math.abs(min.y) < 1e-6 && Math.abs(max.y - LED_HEIGHT) < 1e-6);
assert.ok(Math.abs(max.z - min.z - LED_DEPTH) < 1e-6 && Math.abs(max.z + min.z) < 1e-6);
assert.equal(geometry.groups.length, 2);
assert.equal(ledGeometry(2.4), geometry); // shared
assert.equal(ledGeometry('x'), ledGeometry(1)); // unknown length = default

console.log('ledStrip ok');
