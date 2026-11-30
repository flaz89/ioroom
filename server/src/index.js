import { DurableObject } from 'cloudflare:workers';
import { getServerByName, routePartykitRequest } from 'partyserver';
import { YServer } from 'y-partyserver';
import * as Y from 'yjs';
import { removeAwarenessStates } from 'y-protocols/awareness';
import { handleMaterials } from './materials.js';
import { handleModels } from './models.js';
import { handleUnderlays } from './underlays.js';
import { shellyCommand, shellyUpdates } from './iot/shelly.js';

/*
* ioroom shared room = one saved environment (level).
* Each room is a Durable Object holding a Yjs document; every client of the room (PC, tablet, phone,
* headset) syncs the same document over a WebSocket (client side: src/sync/roomSync.js).
* The document is persisted in the Durable Object's own storage, so a room survives when everyone leaves.
* URL: wss://<worker host>/parties/rooms/<room id>
*
* ACCESS (development phase): only the owner manages rooms, through the REST API below authenticated with
* `Authorization: Bearer <ADMIN_TOKEN>` (Worker secret: `npx wrangler secret put ADMIN_TOKEN`).
* Existing rooms are open over WebSocket to whoever has the link; a room that does not exist (never created,
* or deleted) closes the socket with code 4004 ("room not found").
*
* "MY ENVIRONMENTS" API (owner only):
*   GET    /api/rooms                 -> [{ id, name, createdAt, updatedAt }] most recently edited first
*   POST   /api/rooms                 { name? } -> new empty room
*   PATCH  /api/rooms/:id             { name } -> rename
*   POST   /api/rooms/:id/duplicate   { name? } -> new room with a copy of the scene
*   DELETE /api/rooms/:id             -> deletes the room and its saved scene (connected clients get 4004)
* The list lives in the RoomRegistry Durable Object (rooms cannot be enumerated otherwise).
*
* MATERIAL LIBRARY API (/api/materials, /files/materials/...): see materials.js (R2 storage).
* FURNITURE CATALOG (/api/models, /files/models/...): see models.js (R2 storage).
* FLOOR PLAN UNDERLAYS (/api/underlays, /files/underlays/...): see underlays.js (R2 storage).
*/
const STORAGE_KEY = 'document';
const CREATED_KEY = 'created';     // set when the owner creates the room
const ROOM_NOT_FOUND = 4004;       // WebSocket close code read by the client (src/sync/roomSync.js)
const DEFAULT_NAME = 'Untitled environment';
const MAX_NAME_LENGTH = 80;
// ponytail: a single registry for the single owner; one registry per user id when accounts arrive
const OWNER_REGISTRY = 'owner';

// Connections refused by onConnect (missing room, unknown device key). Closed at their FIRST MESSAGE, not in
// onConnect: with hibernation a close sent while the socket is being accepted reached the client only ~10 s
// later, or never (wrangler dev). Both the app (Yjs sync) and devices (Shelly full status) speak at once;
// a silent socket is closed after REFUSED_CLOSE_MS. The mark lives in the connection state (survives hibernation).
const REFUSED_CLOSE_MS = 2000;
const isRefused = (connection) => connection.state?.refused != null;
function refuse(connection, code, reason) {
    connection.setState({ refused: [code, reason] });
    setTimeout(() => connection.close(code, reason), REFUSED_CLOSE_MS);
}

// PRESENCE TIMEOUT (same values as the client, src/sync/presence.js): y-partyserver turns Yjs' awareness
// timeout off and removes a presence only when its socket closes, so a client that vanished without a clean
// close (headset asleep, browser killed) stayed in the room's memory and was handed to every newcomer.
// Clients renew their presence every 15 s; a client not heard for PRESENCE_TIMEOUT_MS is removed here and
// the removal is broadcast to everyone.
const PRESENCE_CHECK_MS = 15000;
const PRESENCE_TIMEOUT_MS = 75000;
const PRESENCE_TIMEOUT_CODE = 4008;              // close code of a timed-out connection
const AWARENESS_IDS_KEY = '__ypsAwarenessIds';   // y-partyserver: awareness ids controlled by a connection

// IoT hub (Room, below)
const IOT_KEY = 'iot';
const IOT_VALUES_KEY = 'iot:values';
const DEVICE_UNKNOWN = 4003;           // close code: unknown / changed / removed device key
const DEVICE_REPLACED = 4009;          // close code: the same device connected again
const COMMAND_INTERVAL_MS = 300;       // at most one command every 300 ms per entity (no flicker on 230 V)
const newDeviceKey = () => crypto.randomUUID().replaceAll('-', '');
// What the user pastes in the device (Shelly: Settings > Outbound WebSocket)
const deviceUrl = (origin, roomId, key) => `${origin.replace(/^http/, 'ws')}/parties/rooms/${roomId}?device=${key}`;

export class Room extends YServer {
    // HIBERNATION: with only devices connected (24/7) the object sleeps between their messages and costs
    // nothing; app clients keep it awake as before (the presence timer runs while they are connected).
    static options = { hibernate: true };

    // onSave cadence: after edits settle (debounce), at most every 10 s while editing, and when the room empties
    static callbackOptions = { debounceWait: 2000, debounceMaxWait: 10000, timeout: 5000 };

    // Presence timeout: tracks when each awareness client was last heard, once YServer has set the
    // document (and its awareness) up; the periodic check runs only while someone is connected
    async onStart() {
        await super.onStart();
        this.lastHeard = new Map(); // awareness client id -> ms
        this.presenceTimer = null;
        this.document.awareness.on('update', ({ added, updated }) => {
            const now = Date.now();
            for (const clientId of [...added, ...updated]) this.lastHeard.set(clientId, now);
        });
    }

    // Checks the presences every PRESENCE_CHECK_MS; stops when the room is empty (it never keeps the
    // Durable Object awake on its own), restarted by the next connection
    startPresenceTimeout() {
        if (this.presenceTimer != null) return;
        const awareness = this.document.awareness;
        const lastHeard = this.lastHeard;
        this.presenceTimer = setInterval(() => {
            if ([...this.getConnections()].length === 0) {
                clearInterval(this.presenceTimer);
                this.presenceTimer = null;
                return;
            }
            const now = Date.now();
            const stale = [...awareness.getStates().keys()].filter((clientId) => {
                if (!lastHeard.has(clientId)) lastHeard.set(clientId, now);
                return now - lastHeard.get(clientId) > PRESENCE_TIMEOUT_MS;
            });
            if (stale.length === 0) return;
            stale.forEach((clientId) => lastHeard.delete(clientId));
            // origin null: YServer's own awareness handler broadcasts the removal to every connection
            removeAwarenessStates(awareness, stale, null);
            // and the half-open sockets behind them are closed (a live client would just reconnect).
            // ponytail: reads y-partyserver's internal per-connection key of the awareness ids it controls
            const staleIds = new Set(stale);
            for (const connection of this.getConnections()) {
                const ids = connection.state?.[AWARENESS_IDS_KEY] ?? [];
                if (ids.length > 0 && ids.every((id) => staleIds.has(id))) connection.close(PRESENCE_TIMEOUT_CODE, 'Presence timeout');
            }
        }, PRESENCE_CHECK_MS);
    }

    // Called once when the first client connects: restore the saved document, if any
    async onLoad() {
        const saved = await this.ctx.storage.get(STORAGE_KEY);
        if (saved != null) Y.applyUpdate(this.document, new Uint8Array(saved));
    }

    // A room exists once created by the owner (or, for rooms made before access control, once saved)
    async roomExists() {
        return (await this.ctx.storage.get(CREATED_KEY)) === true || (await this.ctx.storage.get(STORAGE_KEY)) != null;
    }

    // IoT DEVICES (docs/plans/2026-11-27-feat-iot-devices-plan.md): a device opens its own WebSocket to the room
    // URL with `?device=<key>` (Shelly "Outbound WebSocket"). Tagged 'device', it never sees the Yjs document:
    // getConnections() without a tag (used by YServer for every broadcast, and by the presence timer) lists
    // only the app's clients ('app').
    getConnectionTags(connection, context) {
        return [new URL(context.request.url).searchParams.has('device') ? 'device' : 'app'];
    }

    getConnections(tag) {
        return super.getConnections(tag ?? 'app');
    }

    // Existing rooms accept everyone with the link; rooms are created only through the API (create())
    async onConnect(connection, context) {
        if (this.deleted || !(await this.roomExists())) {
            return refuse(connection, ROOM_NOT_FOUND, 'Room not found');
        }
        if (connection.tags.includes('device')) {
            return this.onDeviceConnect(connection, new URL(context.request.url).searchParams.get('device'));
        }
        this.startPresenceTimeout();
        await super.onConnect(connection, context);
        this.sendCustomMessage(connection, JSON.stringify({ iot: await this.iotSnapshot() }));
    }

    onMessage(connection, message) {
        if (isRefused(connection)) return connection.close(...connection.state.refused);
        if (connection.tags.includes('device')) return this.onDeviceMessage(connection, message);
        return super.onMessage(connection, message);
    }

    // ---- IoT HUB -------------------------------------------------------------------------------------------
    // Storage (never in the Yjs document: keys must not reach guests):
    //   IOT_KEY        { devices: { <id>: { id, name, family, key } }, entities: { <id>: { id, device, component,
    //                  capability, name, guests } } }  (entity id = "<device id>:<component>")
    //   IOT_VALUES_KEY { <entity id>: { value, at } }  last value reported by the device, written only when it
    //                  CHANGES (a battery sensor sleeps: "updated 12 min ago" must survive the object's eviction)
    // App clients get the public snapshot (no keys) as a custom message { iot } on connect and on every change.

    async iotConfig() {
        return (await this.ctx.storage.get(IOT_KEY)) ?? { devices: {}, entities: {} };
    }

    // Open connections of a device (a reconnecting device may briefly have two)
    deviceConnections(deviceId, except) {
        return [...super.getConnections('device')]
            .filter((c) => c !== except && c.readyState === WebSocket.READY_STATE_OPEN && c.state?.device === deviceId);
    }

    async iotSnapshot(except) {
        const { devices, entities } = await this.iotConfig();
        return {
            devices: Object.values(devices).map(({ id, name, family }) => ({ id, name, family, online: this.deviceConnections(id, except).length > 0 })),
            entities: Object.values(entities),
            values: (await this.ctx.storage.get(IOT_VALUES_KEY)) ?? {}
        };
    }

    // `except`: a device connection that is closing (still listed while onClose runs)
    async broadcastIot(except) {
        this.broadcastCustomMessage(JSON.stringify({ iot: await this.iotSnapshot(except) }));
    }

    async onDeviceConnect(connection, key) {
        const { devices } = await this.iotConfig();
        const device = key && Object.values(devices).find((d) => d.key === key);
        if (!device) {
            return refuse(connection, DEVICE_UNKNOWN, 'Unknown device key');
        }
        // the newest connection wins (the old one is a dead socket the device has given up on)
        this.deviceConnections(device.id, connection).forEach((c) => c.close(DEVICE_REPLACED, 'Replaced'));
        connection.setState({ device: device.id }); // kept across hibernation
        await this.broadcastIot();
    }

    async onDeviceMessage(connection, text) {
        const deviceId = connection.state?.device;
        let message;
        try { message = JSON.parse(text); } catch { return; }
        if (message.error) console.log(`[iot] ${deviceId}: ${JSON.stringify(message.error)}`); // a refused command
        const updates = shellyUpdates(message);
        if (updates.length === 0) return;
        const config = await this.iotConfig();
        const values = (await this.ctx.storage.get(IOT_VALUES_KEY)) ?? {};
        let configChanged = false, valuesChanged = false;
        for (const { component, capability, value } of updates) {
            const id = `${deviceId}:${component}`;
            if (!config.entities[id]) {
                config.entities[id] = { id, device: deviceId, component, capability, name: null, guests: false };
                configChanged = true;
            }
            if (JSON.stringify(values[id]?.value) !== JSON.stringify(value)) {
                values[id] = { value, at: Date.now() };
                valuesChanged = true;
            }
        }
        if (configChanged) await this.ctx.storage.put(IOT_KEY, config);
        if (valuesChanged) await this.ctx.storage.put(IOT_VALUES_KEY, values);
        if (configChanged || valuesChanged) await this.broadcastIot();
    }

    async onClose(connection, code, reason, wasClean) {
        if (!connection.tags.includes('device')) return super.onClose(connection, code, reason, wasClean);
        if (!isRefused(connection)) await this.broadcastIot(connection); // offline
    }

    // RPC (Worker, POST /api/rooms/:id/iot/:entity): a command for an entity -> { status, error? }.
    // The state shown stays the one the device reports back (NotifyStatus), never this request.
    async iotCommand(entityId, value, admin) {
        const { entities } = await this.iotConfig();
        const entity = entities[entityId];
        if (!entity) return { status: 404, error: 'Unknown entity' };
        if (!entity.guests && !admin) return { status: 403, error: 'Guests cannot command this device' };
        this.lastCommand ??= new Map(); // ponytail: in memory, forgotten if the object hibernates (fine: > 300 ms)
        if (Date.now() - (this.lastCommand.get(entityId) ?? 0) < COMMAND_INTERVAL_MS) return { status: 429, error: 'Too fast' };
        this.commandId = (this.commandId ?? 0) + 1;
        const request = shellyCommand(entity.component, value, this.commandId);
        if (!request) return { status: 400, error: 'Unsupported value' };
        const [connection] = this.deviceConnections(entity.device);
        if (!connection) return { status: 503, error: 'Device offline' };
        this.lastCommand.set(entityId, Date.now());
        connection.send(JSON.stringify(request));
        return { status: 202 };
    }

    // RPC, owner only (Worker, /api/rooms/:id/devices...). `url` of a device = what to paste in it.
    async iotDevices(origin) {
        const { devices, entities } = await this.iotConfig();
        const snapshot = await this.iotSnapshot();
        return {
            devices: Object.values(devices).map((d) => ({ ...snapshot.devices.find((s) => s.id === d.id), url: deviceUrl(origin, this.name, d.key) })),
            entities: Object.values(entities),
            values: snapshot.values
        };
    }

    async iotAddDevice(origin, name) {
        const config = await this.iotConfig();
        const device = { id: crypto.randomUUID().slice(0, 8), name, family: 'shelly', key: newDeviceKey() };
        config.devices[device.id] = device;
        await this.ctx.storage.put(IOT_KEY, config);
        await this.broadcastIot();
        return { id: device.id, name, family: device.family, online: false, url: deviceUrl(origin, this.name, device.key) };
    }

    // { name } and/or { key: true } = new key (the old URL stops working, its connection is closed)
    async iotUpdateDevice(origin, id, fields) {
        const config = await this.iotConfig();
        const device = config.devices[id];
        if (!device) return null;
        if (fields.name) device.name = fields.name;
        if (fields.key) {
            device.key = newDeviceKey();
            this.deviceConnections(id).forEach((c) => c.close(DEVICE_UNKNOWN, 'Key changed'));
        }
        await this.ctx.storage.put(IOT_KEY, config);
        await this.broadcastIot();
        return (await this.iotDevices(origin)).devices.find((d) => d.id === id);
    }

    async iotRemoveDevice(id) {
        const config = await this.iotConfig();
        if (!config.devices[id]) return false;
        this.deviceConnections(id).forEach((c) => c.close(DEVICE_UNKNOWN, 'Device removed'));
        delete config.devices[id];
        const values = (await this.ctx.storage.get(IOT_VALUES_KEY)) ?? {};
        for (const entity of Object.values(config.entities)) {
            if (entity.device === id) { delete config.entities[entity.id]; delete values[entity.id]; }
        }
        await this.ctx.storage.put({ [IOT_KEY]: config, [IOT_VALUES_KEY]: values });
        await this.broadcastIot();
        return true;
    }

    // { name?, guests? }
    async iotUpdateEntity(id, fields) {
        const config = await this.iotConfig();
        const entity = config.entities[id];
        if (!entity) return null;
        if (typeof fields.name === 'string') entity.name = fields.name.trim().slice(0, MAX_NAME_LENGTH) || null;
        if (typeof fields.guests === 'boolean') entity.guests = fields.guests;
        await this.ctx.storage.put(IOT_KEY, config);
        await this.broadcastIot();
        return entity;
    }

    // VOICE CHAT signaling (client: src/sync/voice.js): WebRTC offers / answers / ICE candidates are relayed
    // to the other clients of the room, each message says who it is for ({ to } = awareness client id).
    // ponytail: broadcast and filtered by the clients (a few small messages per peer); route per connection
    // (y-partyserver's awareness ids per connection) if rooms get crowded.
    // Only voice messages are relayed: a client must not fake the IoT state ({ iot }) for the others.
    onCustomMessage(connection, message) {
        if (isRefused(connection) || message.length > 20000 || !message.startsWith('{"voice"')) return;
        this.broadcastCustomMessage(message, connection);
    }

    // Save the whole document as a single Yjs update.
    // ponytail: one storage value per room (fine for scenes of primitives, ~2 MB value limit);
    // split into chunks or keep incremental updates if environments grow (e.g. embedded models).
    // Also refreshes the room's "last edited" time in the registry (and registers rooms made before it).
    async onSave() {
        if (this.deleted) return; // a pending save must not bring a deleted room back
        await this.ctx.storage.put(STORAGE_KEY, Y.encodeStateAsUpdate(this.document));
        await registry(this.env).upsert(this.name, {});
    }

    // RPC (API only, via getServerByName so the document is already loaded):

    // Marks the room as existing, optionally starting from a scene copied from another room
    async create(state) {
        await this.ctx.storage.put(CREATED_KEY, true);
        if (state) Y.applyUpdate(this.document, state);
        await this.onSave();
    }

    // R2 keys of the floor plan underlays this room's document uses (plan levels: src/plan/planModel.js
    // level.underlay.url = <origin>/files/<key>). Read from the live document: always current, also while
    // people are editing. Used by the storage cleanup (underlays.js).
    underlayKeys() {
        const levels = this.document.getMap('plan').get('levels');
        return (Array.isArray(levels) ? levels : [])
            .map((level) => level?.underlay?.url?.match(/\/files\/(underlays\/[^/?#]+)$/)?.[1])
            .filter(Boolean);
    }

    // Current scene as a single Yjs update (used to duplicate the room)
    exportState() {
        return Y.encodeStateAsUpdate(this.document);
    }

    // Deletes the saved scene and disconnects everyone. The flag covers this instance's lifetime
    // (in-memory document, pending saves); once evicted, the empty storage means "not found".
    async destroy() {
        this.deleted = true;
        for (const connection of [...this.getConnections(), ...super.getConnections('device')]) connection.close(ROOM_NOT_FOUND, 'Room deleted');
        await this.ctx.storage.deleteAll();
    }
}

/*
* List of the owner's rooms: one storage entry per room, key "room:<id>",
* value { id, name, createdAt, updatedAt } (ms timestamps).
*/
export class RoomRegistry extends DurableObject {
    async list() {
        const rooms = [...(await this.ctx.storage.list({ prefix: 'room:' })).values()];
        return rooms.sort((a, b) => b.updatedAt - a.updatedAt);
    }

    get(id) {
        return this.ctx.storage.get(`room:${id}`);
    }

    // Creates the entry if missing, merges `fields` (e.g. name) and refreshes updatedAt
    async upsert(id, fields) {
        const now = Date.now();
        const room = { id, name: DEFAULT_NAME, createdAt: now, ...(await this.get(id)), ...fields, updatedAt: now };
        await this.ctx.storage.put(`room:${id}`, room);
        return room;
    }

    remove(id) {
        return this.ctx.storage.delete(`room:${id}`);
    }
}

const registry = (env) => env.RoomRegistry.get(env.RoomRegistry.idFromName(OWNER_REGISTRY));
const room = (env, id) => getServerByName(env.Rooms, id);

// Every underlay file any registered environment uses (storage cleanup). If some rooms cannot be read it
// throws, naming them and why: the cleanup then deletes nothing (a room it could not check might use any file).
async function usedUnderlayKeys(env) {
    const entries = await registry(env).list();
    const results = await Promise.allSettled(entries.map(async (entry) => (await room(env, entry.id)).underlayKeys()));
    const failed = results
        .map((result, index) => (result.status === 'rejected' ? `"${entries[index].name}" (${result.reason?.message ?? result.reason})` : null))
        .filter(Boolean);
    if (failed.length > 0) throw new Error(`Cannot read ${failed.join(', ')}`);
    return results.flatMap((result) => result.value);
}

// CORS: the app runs on another origin (Vercel, localhost). Bearer token, no cookies, so "*" is fine.
const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400'
};
const json = (body, status = 200) => Response.json(body, { status, headers: CORS });
const error = (message, status) => json({ error: message }, status);

// Whether the request carries the owner's token
const isOwner = (request, env) => Boolean(env.ADMIN_TOKEN)
    && request.headers.get('Authorization')?.replace(/^Bearer /, '') === env.ADMIN_TOKEN;

// Name from the request body: trimmed and capped; `fallback` when missing or blank
async function readName(request, fallback) {
    const body = await request.json().catch(() => ({}));
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, MAX_NAME_LENGTH) : '';
    return name || fallback;
}

// Handles /api/rooms[/:id[/duplicate]]; null for any other path
async function handleApi(request, env) {
    const match = new URL(request.url).pathname.match(/^\/api\/rooms(?:\/([\w-]+))?(\/duplicate)?\/?$/);
    if (!match) return null;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (!isOwner(request, env)) return error('Unauthorized', 401);

    const [, id, duplicate] = match;
    const rooms = registry(env);
    const method = request.method;

    if (!id) {
        if (method === 'GET') return json(await rooms.list());
        if (method === 'POST') {
            const newId = crypto.randomUUID();
            const entry = await rooms.upsert(newId, { name: await readName(request, DEFAULT_NAME) });
            await (await room(env, newId)).create();
            return json(entry, 201);
        }
        return error('Method not allowed', 405);
    }

    const entry = await rooms.get(id);
    if (!entry) return error('Room not found', 404);

    if (duplicate) {
        if (method !== 'POST') return error('Method not allowed', 405);
        const newId = crypto.randomUUID();
        const state = await (await room(env, id)).exportState();
        const copy = await rooms.upsert(newId, { name: await readName(request, `${entry.name} (copy)`) });
        await (await room(env, newId)).create(state);
        return json(copy, 201);
    }
    if (method === 'PATCH') return json(await rooms.upsert(id, { name: await readName(request, entry.name) }));
    if (method === 'DELETE') {
        await (await room(env, id)).destroy();
        await rooms.remove(id);
        return new Response(null, { status: 204, headers: CORS });
    }
    return error('Method not allowed', 405);
}

/*
* GET /api/turn?room=<id> -> { iceServers } for the voice chat (src/sync/voice.js): short-lived Cloudflare TURN
* credentials, only for rooms that exist (strangers cannot spend the TURN traffic). The TURN key stays here
* (Worker secrets TURN_KEY_ID, TURN_KEY_API_TOKEN). Without the secrets, or if Cloudflare fails: 503, the
* client goes on with STUN only.
*/
const TURN_TTL_S = 86400; // credentials valid one day (the client asks again on every join after half of it)
async function handleTurn(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/turn') return null;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET') return error('Method not allowed', 405);
    const id = url.searchParams.get('room');
    if (!id || !(await registry(env).get(id))) return error('Room not found', 404);
    if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return error('TURN not configured', 503);
    const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TURN_TTL_S })
    });
    if (!response.ok) return error(`TURN credentials failed (${response.status})`, 503);
    const { iceServers } = await response.json();
    return json({ iceServers, ttl: TURN_TTL_S });
}

/*
* IoT (docs/plans/2026-11-27-feat-iot-devices-plan.md):
*   POST   /api/rooms/:id/iot/:entity     { on } -> 202, the device answers over the room's WebSocket.
*                                         Anyone with the link if the entity allows guests, else owner only.
*   GET    /api/rooms/:id/devices         owner: { devices: [{ id, name, family, online, url }], entities, values }
*   POST   /api/rooms/:id/devices         owner, { name? } -> new device with its URL (to paste in the device)
*   PATCH  /api/rooms/:id/devices/:dev    owner, { name?, key: true? } (new key: the old URL stops working)
*   DELETE /api/rooms/:id/devices/:dev    owner
*   PATCH  /api/rooms/:id/entities/:ent   owner, { name?, guests? }
*/
async function handleIot(request, env) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/rooms\/([\w-]+)\/(iot|devices|entities)(?:\/([^/]+))?\/?$/);
    if (!match) return null;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const [, roomId, kind, rawId] = match;
    const id = rawId && decodeURIComponent(rawId);
    if (!(await registry(env).get(roomId))) return error('Room not found', 404);
    const target = await room(env, roomId);
    const owner = isOwner(request, env);
    const body = ['POST', 'PATCH'].includes(request.method) ? await request.json().catch(() => ({})) : {};

    if (kind === 'iot') {
        if (request.method !== 'POST' || !id) return error('Method not allowed', 405);
        const result = await target.iotCommand(id, body, owner);
        return result.error ? error(result.error, result.status) : new Response(null, { status: result.status, headers: CORS });
    }
    if (!owner) return error('Unauthorized', 401);
    if (kind === 'devices') {
        if (!id && request.method === 'GET') return json(await target.iotDevices(url.origin));
        if (!id && request.method === 'POST') {
            const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, MAX_NAME_LENGTH) : 'Shelly';
            return json(await target.iotAddDevice(url.origin, name), 201);
        }
        if (id && request.method === 'PATCH') {
            const name = typeof body.name === 'string' ? body.name.trim().slice(0, MAX_NAME_LENGTH) : '';
            const device = await target.iotUpdateDevice(url.origin, id, { name, key: body.key === true });
            return device ? json(device) : error('Device not found', 404);
        }
        if (id && request.method === 'DELETE') {
            return (await target.iotRemoveDevice(id)) ? new Response(null, { status: 204, headers: CORS }) : error('Device not found', 404);
        }
    }
    if (kind === 'entities' && id && request.method === 'PATCH') {
        const entity = await target.iotUpdateEntity(id, body);
        return entity ? json(entity) : error('Entity not found', 404);
    }
    return error('Method not allowed', 405);
}

export default {
    // /api/rooms -> owner API; /api/turn -> voice chat relay credentials; /api/materials, /files/materials ->
    // material library (materials.js); /parties/:party/:room -> the matching room; anything else is not served
    async fetch(request, env) {
        return (await handleIot(request, env))
            ?? (await handleApi(request, env))
            ?? (await handleTurn(request, env))
            ?? (await handleMaterials(request, env, { cors: CORS, isOwner: (r) => isOwner(r, env) }))
            ?? (await handleModels(request, env, { cors: CORS, isOwner: (r) => isOwner(r, env) }))
            ?? (await handleUnderlays(request, env, { cors: CORS, isOwner: (r) => isOwner(r, env), usedKeys: () => usedUnderlayKeys(env) }))
            ?? (await routePartykitRequest(request, env))
            ?? new Response('Not Found', { status: 404 });
    }
};
