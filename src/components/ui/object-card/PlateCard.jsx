import { useStore } from '../../../store/appStore';
import { HEIGHT, PLATE_FINISHES, keyWiringId, plateFits, plateLayout } from '../../../models/plate';
import { isLockedByOther } from '../../../sync/presence';
import WiringSection from './WiringSection';
import CmField from './CmField';

/*
* Product card body of a procedural WALL PLATE (models/plate.js): commands and Schuko sockets (−/+, only what
* fits a 3, 4 or 7 module plate), finish, HEIGHT (floor to the plate's center, cm: the electricians' measure),
* then the wiring of every command key (its own line, WiringSection).
* Commands, sockets and finish are changed in the Designer only (the tour visits, it switches the keys).
*/
export default function PlateCard({ object }) {
    const isDesigner = useStore((state) => state.workspace === 'designer');
    const setPlate = useStore((state) => state.setPlate);
    const layout = plateLayout(object.commands, object.sockets);
    const locked = isLockedByOther(object.id);
    const editable = isDesigner && !locked;
    const updateObject = useStore((state) => state.updateObject);
    // height = floor to the CENTER of the plate (never below the floor)
    const setHeight = (meters) => {
        const [x, , z] = object.position;
        updateObject(object.id, { position: [x, Math.max(0, meters - HEIGHT / 2), z] });
    };

    const stepper = (label, field) => {
        const change = (delta) => ({ commands: object.commands, sockets: object.sockets, [field]: object[field] + delta });
        const fits = (delta) => { const next = change(delta); return plateFits(next.commands, next.sockets); };
        return (
            <div className="object-card-size">
                <span>{label}</span>
                {editable ? (
                    <span className="object-card-stepper">
                        <button aria-label={`Fewer ${label.toLowerCase()}`} disabled={!fits(-1)} onClick={() => setPlate(object.id, change(-1))}>−</button>
                        <b>{object[field]}</b>
                        <button aria-label={`More ${label.toLowerCase()}`} disabled={!fits(1)} onClick={() => setPlate(object.id, change(1))}>+</button>
                    </span>
                ) : <b>{object[field]}</b>}
            </div>
        );
    };

    return (
        <div className="object-card-body">
            <span className="object-card-meta">
                {layout ? `${layout.modules} modules · ${Math.round(layout.width * 1000) / 10} × ${layout.height * 100} cm` : ''}
            </span>
            <CmField label="Height (center)" title="Height from the floor to the center, cm" editable={editable}
                value={object.position[1] + HEIGHT / 2} onCommit={setHeight} />
            {stepper('Commands', 'commands')}
            {stepper('Schuko sockets', 'sockets')}
            <span className="object-card-variant-label">Finish · {(PLATE_FINISHES[object.finish] ?? PLATE_FINISHES.white).label}</span>
            <div className="object-card-variants" role="radiogroup" aria-label="Finish">
                {Object.entries(PLATE_FINISHES).map(([id, finish]) => (
                    <button key={id} role="radio" aria-checked={object.finish === id} aria-label={finish.label}
                        className={object.finish === id ? 'is-active' : ''} disabled={!editable} style={{ background: finish.plate }}
                        onClick={() => object.finish !== id && setPlate(object.id, { finish: id })} />
                ))}
            </div>
            {Array.from({ length: object.commands }, (_, key) => (
                <WiringSection key={key} id={keyWiringId(object.id, key)} role="switch"
                    label={object.commands > 1 ? `Key ${key + 1}` : null} />
            ))}
        </div>
    );
}
