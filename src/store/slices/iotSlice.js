/*
* IoT state of the room, as the hub sends it ({ iot } custom message on connect and on every change:
* sync/roomSync.js): devices { id, name, family, online }, entities { id, device, component, capability,
* name, guests }, values { <entity id>: { value, at } }. Never saved here: the device is the truth.
* iotPending { <entity id>: true } while a command waits for the device's answer (IOT_PENDING_MS at most);
* iotError = { entity, message } of the last refused command (offline, not allowed...).
*/
export const EMPTY_IOT = { devices: [], entities: [], values: {} };

export const createIotSlice = (set) => ({
    iot: EMPTY_IOT,
    setIot: (iot) => set((state) => ({
        iot,
        // an answer (any new value of the entity) ends the wait
        iotPending: Object.fromEntries(Object.entries(state.iotPending).filter(([id]) => iot.values[id]?.at === state.iot.values[id]?.at))
    })),
    iotPending: {},
    setIotPending: (entityId, pending) => set((state) => {
        const { [entityId]: _was, ...rest } = state.iotPending;
        return { iotPending: pending ? { ...rest, [entityId]: true } : rest };
    }),
    iotError: null,
    setIotError: (iotError) => set({ iotError })
});
