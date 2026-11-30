import { API_ORIGIN, adminToken, getRoomId } from '../sync/roomSync';

/*
* IoT hub of the room (server/src/index.js, handleIot; plan docs/plans/2026-11-27-feat-iot-devices-plan.md).
* The live state arrives over the room's WebSocket ({ iot } custom message, store/slices/iotSlice.js);
* these calls only send commands and manage devices. The owner's token goes along when this device has it.
*/
const base = () => `${API_ORIGIN}/api/rooms/${getRoomId()}`;
const headers = () => ({ 'Content-Type': 'application/json', ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}) });

async function call(path, method, body) {
    const response = await fetch(base() + path, { method, headers: headers(), body: body && JSON.stringify(body) });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `Error ${response.status}`);
    return response.status === 204 || response.status === 202 ? null : response.json();
}

// { on } for a switch entity -> resolves when the hub sent it (the state comes back from the device)
export const commandEntity = (entityId, value) => call(`/iot/${encodeURIComponent(entityId)}`, 'POST', value);

// Owner only
export const listDevices = () => call('/devices', 'GET');               // { devices: [{ ..., url }], entities, values }
export const addDevice = (name) => call('/devices', 'POST', { name });   // { id, name, family, online, url }
// { name } and / or { key: true } = new key (the device must get the new URL)
export const updateDevice = (deviceId, fields) => call(`/devices/${encodeURIComponent(deviceId)}`, 'PATCH', fields);
export const removeDevice = (deviceId) => call(`/devices/${encodeURIComponent(deviceId)}`, 'DELETE');
export const updateEntity =(entityId, fields) => call(`/entities/${encodeURIComponent(entityId)}`, 'PATCH', fields);
