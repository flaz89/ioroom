/*
* End-to-end check of the IoT hub (server/src/index.js, Room + handleIot) with a SIMULATED Shelly 1 Mini Gen4
* that replays the messages recorded from the real one (server/iot-fixtures/shelly1minig4.jsonl).
* Needs a local server with a known token, like api.check.mjs:
*   echo "ADMIN_TOKEN=test" > server/.dev.vars && npm --prefix server run dev
* then: node server/iot.check.mjs   (env SYNC_HOST / ADMIN_TOKEN override localhost:8787 / "test")
* Prints OK, or throws on the first failed assertion.
*/
import * as Y from 'yjs';
import YProvider from 'y-partyserver/provider';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const H = process.env.SYNC_HOST ?? 'localhost:8787', B = `http://${H}/api/rooms`;
const auth = { Authorization: `Bearer ${process.env.ADMIN_TOKEN ?? 'test'}`, 'Content-Type': 'application/json' };
const api = (p, m = 'GET', body, headers = auth) => fetch(B + p, { method: m, headers, body: body && JSON.stringify(body) });
const guest = (p, body) => api(p, 'POST', body, { 'Content-Type': 'application/json' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const recorded = readFileSync(new URL('./iot-fixtures/shelly1minig4.jsonl', import.meta.url), 'utf8').trim().split('\n');
const relayOn = (on) => JSON.stringify({ src: 'shelly1minig4-test', dst: 'ws', method: 'NotifyStatus', params: { ts: 1, 'switch:0': { output: on, source: 'WS_in' } } });

// App client: the latest { iot } snapshot the room sent
function openApp(id) {
  const res = { iot: null, provider: new YProvider(H, id, new Y.Doc(), { party: 'rooms' }) };
  res.provider.on('custom-message', (text) => { const m = JSON.parse(text); if (m.iot) res.iot = m.iot; });
  return res;
}
// Simulated Shelly: answers Switch.Set like the real one (NotifyStatus with the new output)
function openShelly(url) {
  const ws = new WebSocket(url.replace(/^wss?:\/\/[^/]+/, `ws://${H}`));
  const res = { ws, received: [], closeCode: null };
  ws.onmessage = (e) => {
    res.received.push(e.data);
    const m = JSON.parse(e.data); // binary (Yjs) would throw: devices must only get JSON
    if (m.method === 'Switch.Set') ws.send(relayOn(m.params.on));
  };
  ws.onclose = (e) => { res.closeCode = e.code; };
  return new Promise((resolve) => { ws.onopen = () => resolve(res); setTimeout(() => resolve(res), 1500); });
}

const { id: roomId } = await (await api('', 'POST', { name: 'iot check' })).json();
assert.equal((await api(`/${roomId}/devices`, 'GET', undefined, {})).status, 401);
assert.equal((await guest(`/${roomId}/iot/nope:switch:0`, { on: true })).status, 404);

const added = await (await api(`/${roomId}/devices`, 'POST', { name: 'Mini' })).json();
assert.match(added.url, /^ws:\/\/.+\/parties\/rooms\/.+\?device=[0-9a-f]{32}$/);
const app = openApp(roomId); await sleep(1000);
assert.equal(app.iot.devices[0].online, false);

// wrong key: refused
const intruder = await openShelly(added.url.replace(/device=\w+/, 'device=wrong'));
intruder.ws.send(recorded[0]); await sleep(500);
assert.equal(intruder.closeCode, 4003);
assert.equal(app.iot.devices[0].online, false);

// the device connects and sends its full status: entity discovered, value off, online
const shelly = await openShelly(added.url);
for (const line of recorded.slice(0, 1)) shelly.ws.send(line);
await sleep(800);
const entityId = `${added.id}:switch:0`;
assert.equal(app.iot.devices[0].online, true);
assert.deepEqual(app.iot.entities.map((e) => e.id), [entityId]);
assert.deepEqual(app.iot.values[entityId].value, { on: false });
// the whole recording (wall switch + web page) ends with the relay off; counters and sys messages ignored
for (const line of recorded.slice(1)) shelly.ws.send(line);
await sleep(800);
assert.deepEqual(app.iot.values[entityId].value, { on: false });

// guests cannot command by default; the owner can, the device answers and everyone sees it
const path = `/${roomId}/iot/${encodeURIComponent(entityId)}`;
assert.equal((await guest(path, { on: true })).status, 403);
assert.equal((await api(path, 'POST', { on: true })).status, 202);
assert.equal((await api(path, 'POST', { on: false })).status, 429); // < 300 ms
await sleep(600);
assert.deepEqual(app.iot.values[entityId].value, { on: true });
assert.ok(shelly.received.some((m) => JSON.parse(m).method === 'Switch.Set'));
assert.equal((await api(path, 'POST', { on: 'yes' })).status, 400);

// the owner lets guests command it
await api(`/${roomId}/entities/${encodeURIComponent(entityId)}`, 'PATCH', { name: 'Lampada', guests: true });
await sleep(400);
assert.equal((await guest(path, { on: false })).status, 202);
await sleep(600);
assert.deepEqual(app.iot.values[entityId].value, { on: false });
assert.equal(app.iot.entities[0].name, 'Lampada');
assert.ok(!JSON.stringify(app.iot).includes(added.url.split('device=')[1])); // no key for the app

// a client cannot fake the IoT state for the others
const other = openApp(roomId); await sleep(1000);
app.provider.sendMessage(JSON.stringify({ iot: { devices: [], entities: [], values: {} } }));
await sleep(500);
assert.equal(other.iot.entities.length, 1);
// the last value is kept for newcomers
assert.deepEqual(other.iot.values[entityId].value, { on: false });

// a new key disconnects the device; the old URL is refused
const { url: newUrl } = await (await api(`/${roomId}/devices/${added.id}`, 'PATCH', { key: true })).json();
await sleep(500);
assert.equal(app.iot.devices[0].online, false);
assert.notEqual(newUrl, added.url);
const again = await openShelly(newUrl); await sleep(500);
assert.equal(app.iot.devices[0].online, true);
again.ws.close(); await sleep(500);
assert.equal(app.iot.devices[0].online, false);

// removing the device removes its entities and values
assert.equal((await api(`/${roomId}/devices/${added.id}`, 'DELETE')).status, 204);
await sleep(400);
assert.deepEqual(app.iot, { devices: [], entities: [], values: {} });

assert.equal(shelly.closeCode, 4003); // key changed
app.provider.destroy(); other.provider.destroy();
assert.equal((await api(`/${roomId}`, 'DELETE')).status, 204);
console.log('OK');
process.exit(0);
