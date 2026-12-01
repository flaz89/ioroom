import { useStore } from '../../../store/appStore';
import { DEFAULT_KELVIN, LED_HEIGHT, LED_KELVINS, LED_LENGTH, kelvinColor } from '../../../models/ledStrip';
import { isLockedByOther } from '../../../sync/presence';
import WiringSection from './WiringSection';
import CmField from './CmField';

/*
* Product card body of a procedural LED STRIP (models/ledStrip.js): LENGTH (cm, 10 cm – 10 m), height (floor to
* the strip's center), COLOR TEMPERATURE (K, LED_KELVINS), then its wiring as a light (WiringSection: its line,
* or On / Off out of any line). Length, height and color are changed in the Designer only.
*/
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
            <span className="object-card-variant-label">Color temperature</span>
            <div className="object-card-kelvins" role="radiogroup" aria-label="Color temperature">
                {LED_KELVINS.map((value) => (
                    <button key={value} role="radio" aria-checked={kelvin === value} className={kelvin === value ? 'is-active' : ''}
                        disabled={!editable} onClick={() => kelvin !== value && setLedKelvin(object.id, value)}>
                        <span className="object-card-kelvin-dot" style={{ background: kelvinColor(value) }} aria-hidden="true" />
                        {value} K
                    </button>
                ))}
            </div>
            <WiringSection id={object.id} role="light" />
        </div>
    );
}
