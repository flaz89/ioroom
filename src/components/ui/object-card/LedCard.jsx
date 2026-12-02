import { useStore } from '../../../store/appStore';
import { DEFAULT_KELVIN, LED_HEIGHT, LED_KELVIN, LED_LENGTH, kelvinColor } from '../../../models/ledStrip';
import { isLockedByOther } from '../../../sync/presence';
import WiringSection from './WiringSection';
import CmField from './CmField';

/*
* Product card body of a procedural LED STRIP (models/ledStrip.js): LENGTH (cm, 10 cm – 10 m), height (floor to
* the strip's center), COLOR TEMPERATURE (K, slider over LED_KELVIN), then its wiring as a light (WiringSection: its line,
* or On / Off out of any line). Length, height and color are changed in the Designer only.
*/
// Slider track: the light's color along the range, warm on the left
const KELVIN_TRACK = `linear-gradient(to right, ${Array.from({ length: 9 }, (_, i) =>
    kelvinColor(LED_KELVIN.min + (LED_KELVIN.max - LED_KELVIN.min) * i / 8)).join(', ')})`;

export default function LedCard({ object }) {
    const editable = useStore((state) => state.workspace === 'designer') && !isLockedByOther(object.id);
    const setLedLength = useStore((state) => state.setLedLength);
    const setLedKelvin = useStore((state) => state.setLedKelvin);
    const kelvin = object.kelvin ?? DEFAULT_KELVIN;
    const updateObject = useStore((state) => state.updateObject);
    const setHeight = (meters) => {
        const [x, , z] = object.position;
        updateObject(object.id, { position: [x, Math.max(0, meters - LED_HEIGHT / 2), z] });
    };
    return (
        <div className="object-card-body">
            <span className="object-card-meta">Aluminium profile, opal diffuser · {LED_LENGTH.min * 100} cm – {LED_LENGTH.max} m</span>
            <CmField label="Length" editable={editable} value={object.length} onCommit={(meters) => setLedLength(object.id, meters)} />
            <CmField label="Height (center)" title="Height from the floor to the center, cm" editable={editable}
                value={object.position[1] + LED_HEIGHT / 2} onCommit={setHeight} />
            <label className="object-card-kelvin">
                <span className="object-card-variant-label">Color temperature
                    <span className="object-card-kelvin-dot" style={{ background: kelvinColor(kelvin) }} aria-hidden="true" />
                    {kelvin} K
                </span>
                <input type="range" min={LED_KELVIN.min} max={LED_KELVIN.max} step={LED_KELVIN.step} value={kelvin}
                    disabled={!editable} style={{ background: KELVIN_TRACK }}
                    onChange={(event) => setLedKelvin(object.id, event.target.value)} />
            </label>
            <WiringSection id={object.id} role="light" />
        </div>
    );
}
