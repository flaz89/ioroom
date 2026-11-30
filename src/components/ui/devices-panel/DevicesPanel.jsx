import { useState } from 'react';
import CircleButton from '../circle-button/CircleButton';
import { useStore } from '../../../store/appStore';
import { svg } from '../../../utils/svg-logos';
import { addDevice, listDevices, removeDevice, updateDevice, updateEntity } from '../../../iot/iotApi';
import '../share-panel/share-panel.css';
import './devices-panel.css';

/*
* "Devices" settings button (owner, shared room): the real devices of the room's IoT hub (server/src/index.js)
* with their URL to paste in the device, rename, new key (the old URL stops working), delete, and per relay
* "Guests can switch it". The list (with the secret URLs) comes from the owner API when the panel opens and
* after every change; online / offline is live from the store (iotSlice.js).
*/
export default function DevicesPanel() {
    const isOpen = useStore((state) => state.openPanel === 'devices');
    const togglePanel = useStore((state) => state.togglePanel);
    const closePanel = useStore((state) => state.closePanel);
    const live = useStore((state) => state.iot);
    const [list, setList] = useState(null);      // { devices, entities } from the owner API
    const [error, setError] = useState(null);
    const [confirm, setConfirm] = useState(null); // '<action>:<device id>' waiting for the second press
    const [names, setNames] = useState({});       // device names being edited

    const reload = () => listDevices().then(setList, (err) => setError(err.message));
    const run = (action) => { setError(null); setConfirm(null); return action().then(reload, (err) => setError(err.message)); };
    // destructive actions: the first press arms, the second does it
    const armed = (key, action) => (confirm === key ? run(action) : setConfirm(key));

    const toggle = () => {
        togglePanel('devices');
        if (isOpen) return;
        setList(null); setError(null); setConfirm(null); setNames({});
        reload();
    };

    const remove = (id) => armed(`delete:${id}`, async () => {
        await removeDevice(id);
        // lines driven by its relays become virtual again
        const { lines, bindLineDevice } = useStore.getState();
        Object.values(lines).filter((line) => line.device?.startsWith(`${id}:`)).forEach((line) => bindLineDevice(line.id, null));
    });

    const rename = (id) => {
        const name = names[id]?.trim();
        setNames((all) => { const rest = { ...all }; delete rest[id]; return rest; });
        if (name) run(() => updateDevice(id, { name }));
    };

    return (
        <div className="share-control">
            <CircleButton svg={svg.plug} onClick={toggle} isActive={isOpen} title="Devices" />
            {isOpen && (
                <div className="share-backdrop" onClick={closePanel}>
                <div className="share-panel devices-panel" onClick={(event) => event.stopPropagation()}>
                    <span className="share-title">Devices of this room</span>
                    {!list && !error && <span className="devices-meta">Loading…</span>}
                    {list?.devices.length === 0 && <span className="devices-meta">No devices yet</span>}
                    {list?.devices.map((device) => {
                        const online = live.devices.find((item) => item.id === device.id)?.online;
                        return (
                            <div key={device.id} className="devices-item">
                                <div className="devices-row">
                                    <span className={`devices-dot${online ? ' is-online' : ''}`} title={online ? 'Online' : 'Offline'} />
                                    <input className="share-link" aria-label="Device name" maxLength={60}
                                        value={names[device.id] ?? device.name}
                                        onChange={(event) => setNames({ ...names, [device.id]: event.target.value })}
                                        onBlur={() => rename(device.id)}
                                        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()} />
                                </div>
                                {list.entities.filter((entity) => entity.device === device.id).map((entity) => (
                                    <label key={entity.id} className="devices-row devices-meta">
                                        <input type="checkbox" checked={entity.guests}
                                            onChange={(event) => run(() => updateEntity(entity.id, { guests: event.target.checked }))} />
                                        {entity.component} · guests can switch it
                                    </label>
                                ))}
                                <div className="devices-row">
                                    <button onClick={() => navigator.clipboard?.writeText(device.url)}>Copy URL</button>
                                    <button onClick={() => armed(`key:${device.id}`, () => updateDevice(device.id, { key: true }))}
                                        title="The old URL stops working: paste the new one in the device">
                                        {confirm === `key:${device.id}` ? 'Sure?' : 'New key'}
                                    </button>
                                    <button className="is-danger" onClick={() => remove(device.id)}>
                                        {confirm === `delete:${device.id}` ? 'Sure?' : 'Delete'}
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                    {error && <span className="devices-error" role="alert">{error}</span>}
                    {list && <button className="share-copy" onClick={() => run(() => addDevice('Shelly'))}>+ New device</button>}
                    <span className="devices-meta">Shelly: Settings → Outbound WebSocket → Enable, paste the URL, Save, Reboot.</span>
                </div>
                </div>
            )}
        </div>
    );
}
