import { useState } from 'react';
import { useStore } from '../../../store/appStore';
import { isOn as isLightOn, lineOf } from '../../../wiring/lines';
import { getRoomId, isAdmin } from '../../../sync/roomSync';
import { addDevice, updateEntity } from '../../../iot/iotApi';

/*
* VIRTUAL WIRING on the product card (wiring/lines.js, store/slices/wiringSlice.js) of a light or switch:
* - switch: its line (name editable), on / off, "Link lights" (owner, Designer: then a click on a light in
*   the scene adds / removes it; a light of another line asks whether this switch joins that line);
*   owner, in a shared room: the REAL DEVICE driving the line (relay of the room's IoT hub, iotSlice.js),
*   "Guests can switch it", "+ New device" = the URL to paste in the device (Shelly: Outbound WebSocket);
* - light in a line: which line (it is switched from its switch, no button here);
* - light in no line (table lamp): on / off.
*/
// id = the wiring id: the object, or one key of a wall plate (`<id>#<key>`, models/plate.js); label = that key's name
export default function WiringSection({ id, role, label }) {
    const line = useStore((state) => lineOf(state.lines, id));
    const isOn = useStore((state) => isLightOn(state.lines, state.lightsOn, state.iot, id));
    const linking = useStore((state) => state.linkingSwitch === id);
    const conflict = useStore((state) => (state.linkingSwitch === id ? state.lineConflict : null));
    const canWire = useStore((state) => isAdmin && state.workspace === 'designer');
    const iot = useStore((state) => state.iot);
    const pending = useStore((state) => line?.device != null && state.iotPending[line.device] === true);
    const error = useStore((state) => (line?.device != null && state.iotError?.entity === line.device ? state.iotError.message : null));
    const { toggleLightOf, startLinking, stopLinking, joinConflictLine, dismissLineConflict, renameLine, bindLineDevice } = useStore.getState();
    const [name, setName] = useState(null);         // line name being edited
    const [newDevice, setNewDevice] = useState(null); // { url } | { error } after "+ New device"

    const entity = line?.device ? iot.entities.find((item) => item.id === line.device) : null;
    const device = entity ? iot.devices.find((item) => item.id === entity.device) : null;
    const offline = line?.device != null && !device?.online;
    const forbidden = entity != null && !entity.guests && !isAdmin;

    const onOff = (
        <button className={`object-card-power${isOn ? ' is-on' : ''}`} aria-pressed={isOn}
            disabled={pending || offline || forbidden} onClick={() => toggleLightOf(id)}
            title={forbidden ? 'Only the owner can switch this device' : undefined}>
            {pending ? '…' : offline ? 'Offline' : isOn ? 'On' : 'Off'}
        </button>
    );

    if (role === 'light') {
        return (
            <div className="object-card-wiring">
                {line ? <span className="object-card-meta">On {line.name} · switched from its switch</span> : onOff}
            </div>
        );
    }

    const createDevice = async () => {
        try { setNewDevice({ url: (await addDevice('Shelly')).url }); }
        catch (err) { setNewDevice({ error: err.message }); }
    };
    // the relay of each device, named by the user or after its device
    const entityLabel = (item) => {
        const owner = iot.devices.find((d) => d.id === item.device);
        return `${item.name ?? owner?.name ?? 'Device'} · ${item.component}${owner?.online ? '' : ' (offline)'}`;
    };

    return (
        <div className="object-card-wiring">
            {label && <span className="object-card-variant-label">{label}</span>}
            <div className="object-card-size">
                {line && canWire ? (
                    <input className="object-card-line-name" aria-label="Line name" value={name ?? line.name} maxLength={60}
                        onChange={(event) => setName(event.target.value)}
                        onBlur={() => { if (name != null) renameLine(line.id, name); setName(null); }}
                        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()} />
                ) : (
                    <span className="object-card-meta">{line ? line.name : 'No lights linked'}</span>
                )}
                {line && onOff}
            </div>
            {error && <span className="object-card-error" role="alert">{error}</span>}
            {canWire && (
                <button className={`object-card-link-lights${linking ? ' is-active' : ''}`} onClick={() => (linking ? stopLinking() : startLinking(id))}>
                    {linking ? 'Done' : 'Link lights'}
                </button>
            )}
            {linking && !conflict && <span className="object-card-meta">Click the lights of this switch in the scene</span>}
            {conflict && (
                <div className="object-card-conflict" role="alert">
                    <span>This light is on {conflict.line.name}. Link this switch to {conflict.line.name}?</span>
                    <div>
                        <button onClick={joinConflictLine}>Yes</button>
                        <button onClick={dismissLineConflict}>No</button>
                    </div>
                </div>
            )}

            {/* real device: owner, in a shared room (the hub lives in the room) */}
            {line && canWire && getRoomId() && (
                <div className="object-card-device">
                    <label>
                        <span className="object-card-meta">Real device</span>
                        <select value={line.device ?? ''} onChange={(event) => bindLineDevice(line.id, event.target.value || null)}>
                            <option value="">None (virtual)</option>
                            {iot.entities.filter((item) => item.capability === 'switch').map((item) => (
                                <option key={item.id} value={item.id}>{entityLabel(item)}</option>
                            ))}
                        </select>
                    </label>
                    {entity && (
                        <label className="object-card-check">
                            <input type="checkbox" checked={entity.guests} onChange={(event) => updateEntity(entity.id, { guests: event.target.checked })} />
                            <span>Guests can switch it</span>
                        </label>
                    )}
                    {newDevice?.url ? (
                        <div className="object-card-new-device">
                            <span className="object-card-meta">Shelly: Settings → Outbound WebSocket → Enable, paste this URL, Save, Reboot. Its relay then appears above.</span>
                            <code>{newDevice.url}</code>
                            <button onClick={() => navigator.clipboard?.writeText(newDevice.url)}>Copy URL</button>
                        </div>
                    ) : (
                        <button className="object-card-link-lights" onClick={createDevice}>+ New device</button>
                    )}
                    {newDevice?.error && <span className="object-card-error" role="alert">{newDevice.error}</span>}
                </div>
            )}
        </div>
    );
}
