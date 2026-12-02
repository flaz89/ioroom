// node src/models/ledStrip.check.mjs
import assert from 'node:assert/strict';
import { LED_DEPTH, LED_HEIGHT, kelvinColor, ledGeometry, ledKelvin, ledLength } from './ledStrip.js';

// slider kelvin: on the 100 K step, clamped, nonsense refused
assert.equal(ledKelvin(3449), 3400);
assert.equal(ledKelvin('6500'), 6500);
assert.equal(ledKelvin(500), 1800);
assert.equal(ledKelvin(99999), 10000);
assert.equal(ledKelvin('x'), null);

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

// color temperature: warm = orange, daylight = almost white, never out of range
assert.equal(kelvinColor(1000).slice(0, 3), '#ff');
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const [, g27, b27] = rgb(kelvinColor(2700));
const [, g65, b65] = rgb(kelvinColor(6500));
assert.ok(b27 < 120 && g27 < 190, kelvinColor(2700));      // warm white: little blue
assert.ok(g65 > 240 && b65 > 240, kelvinColor(6500));      // daylight: almost white
assert.ok(rgb(kelvinColor(4000))[2] > b27 && rgb(kelvinColor(4000))[2] < b65); // in between
assert.match(kelvinColor(), /^#[0-9a-f]{6}$/);

console.log('ledStrip ok');
