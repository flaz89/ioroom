import { bindDevice, isOn, joinLine, lightKey, lineOf, ofObjects, removeObjects, renameLine, toggleLight } from '../../wiring/lines';
import { commandEntity } from '../../iot/iotApi';

const IOT_PENDING_MS = 4000; // a command without an answer stops waiting (the card shows the real state again)

/*
* VIRTUAL WIRING (wiring/lines.js): `lines` saved in the environment (Y.Map "lines", in the undo history),
* `lightsOn` shared but outside the undo like open doors (Y.Map "lights": { <line id | lamp id>: true }).
* `linkingSwitch` (per device) = the switch whose lights are being picked ("Link lights" on its card);
* `lineConflict` = { lightId, line } while the card asks whether the switch joins that light's line.
*/
export const createWiringSlice = (set, get) => ({
    lines: {},
    setLines: (lines) => set({ lines }),
    lightsOn: {},
    setLightsOn: (lightsOn) => set({ lightsOn }),
    linkingSwitch: null,
    lineConflict: null,

    // On / off of a light (its line) or of a switch's line. A line driven by a real device: the command
    // goes to the device (iot/iotApi.js) and the scene changes only when the device answers.
    toggleLightOf: (objectId) => {
        const state = get();
        const device = lineOf(state.lines, objectId)?.device;
        if (device) {
            if (state.iotPending[device]) return;
            state.setIotError(null);
            state.setIotPending(device, true);
            const done = setTimeout(() => get().setIotPending(device, false), IOT_PENDING_MS);
            commandEntity(device, { on: !isOn(state.lines, state.lightsOn, state.iot, objectId) }).catch((error) => {
                clearTimeout(done);
                get().setIotPending(device, false);
                get().setIotError({ entity: device, message: error.message });
            });
            return;
        }
        set(() => {
            const key = lightKey(state.lines, objectId);
            const { [key]: wasOn, ...rest } = state.lightsOn;
            return { lightsOn: wasOn ? rest : { ...rest, [key]: true } };
        });
    },

    // The line is driven by the IoT entity (null = virtual again)
    bindLineDevice: (lineId, entityId) => set((state) => ({ lines: bindDevice(state.lines, lineId, entityId) })),

    startLinking: (switchId) => set({ linkingSwitch: switchId, lineConflict: null }),
    stopLinking: () => set({ linkingSwitch: null, lineConflict: null }),

    // A light clicked while linking
    linkLight: (lightId) => set((state) => {
        if (!state.linkingSwitch) return {};
        const result = toggleLight(state.lines, state.linkingSwitch, lightId, crypto.randomUUID().slice(0, 8));
        return result.conflict ? { lineConflict: { lightId, line: result.conflict } } : { lines: result.lines, lineConflict: null };
    }),

    // Answer to the conflict: the switch joins the light's line (two-way switch)
    joinConflictLine: () => set((state) => (state.lineConflict
        ? { lines: joinLine(state.lines, state.linkingSwitch, state.lineConflict.line.id), lineConflict: null }
        : {})),
    dismissLineConflict: () => set({ lineConflict: null }),

    renameLine: (lineId, name) => set((state) => ({ lines: renameLine(state.lines, lineId, name) })),

    // Called when objects are deleted (objectsSlice.removeObject)
    forgetWiring: (ids) => set((state) => {
        const lines = removeObjects(state.lines, ids);
        const lightsOn = Object.fromEntries(Object.entries(state.lightsOn).filter(([key]) => !ids.includes(key) && (lines[key] || !state.lines[key])));
        return { lines, lightsOn, linkingSwitch: state.linkingSwitch && ofObjects(state.linkingSwitch, ids) ? null : state.linkingSwitch };
    })
});
