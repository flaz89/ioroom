import { useStore } from '../../../store/appStore';
import { LED_HEIGHT, LED_LENGTH } from '../../../models/ledStrip';
import { isLockedByOther } from '../../../sync/presence';
import WiringSection from './WiringSection';
import CmField from './CmField';

/*
* Product card body of a procedural LED STRIP (models/ledStrip.js): LENGTH (cm, 10 cm – 10 m), height (floor to
* the strip's center), then its wiring as a light (WiringSection: its line, or On / Off out of any line).
* Length and height are changed in the Designer only.
*/
export default function LedCard({ object }) {
    const editable = useStore((state) => state.workspace === 'designer') && !isLockedByOther(object.id);
    const setLedLength = useStore((state) => state.setLedLength);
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
            <WiringSection id={object.id} role="light" />
        </div>
    );
}
