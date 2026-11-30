/*
* SHELLY translator (Gen2/3/4 JSON-RPC over the device's "Outbound WebSocket"): Shelly messages <-> ioroom
* entities. An entity = one component of the device (`switch:0`, later `bthomesensor:200`...) with a common
* CAPABILITY and value (docs/plans/2026-11-27-feat-iot-devices-plan.md); the room never sees the protocol.
* Real messages of a Shelly 1 Mini Gen4: server/iot-fixtures/shelly1minig4.jsonl. Check: node server/src/iot/shelly.check.mjs
*/

// Component type -> [capability, value read from the component's status (null = nothing it cares about)]
// ponytail: switches only; sensors (bthomesensor) and thermostat setpoints (number) join with their steps
const READERS = {
    switch: ['switch', (status) => ('output' in status ? { on: Boolean(status.output) } : null)]
};

// Component updates carried by a device message: [{ component, capability, value }].
// NotifyStatus is partial (only what changed): a status without the value the capability reads is skipped
// (e.g. the per-minute energy counters of a switch that is on).
export function shellyUpdates(message) {
    if (message?.method !== 'NotifyStatus' && message?.method !== 'NotifyFullStatus') return [];
    return Object.entries(message.params ?? {}).flatMap(([component, status]) => {
        const reader = READERS[component.split(':')[0]];
        const value = reader && status && typeof status === 'object' ? reader[1](status) : null;
        return value ? [{ component, capability: reader[0], value }] : [];
    });
}

// RPC request that applies `value` to a component; null if the component or the value is not supported
export function shellyCommand(component, value, id) {
    const [type, index] = component.split(':');
    if (type === 'switch' && typeof value?.on === 'boolean') {
        return { id, src: 'ioroom', method: 'Switch.Set', params: { id: Number(index), on: value.on } };
    }
    return null;
}
