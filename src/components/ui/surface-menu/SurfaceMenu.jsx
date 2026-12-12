import { useEffect, useSyncExternalStore } from 'react';
import { xrStore } from '../../../xr/xrStore';
import { useStore } from '../../../store/appStore';
import { activeLevel } from '../../../plan/planModel';
import { surfaceLabel } from '../../scene/level/room/roomLayout';
import { PLAIN_ID, useMaterial } from '../../../materials/library';
import { MaterialBall } from '../materials-panel/MaterialsPanel';
import '../parts-menu/parts-menu.css';

/*
* SURFACE MENU of a room face (DESIGNER, desktop): opened by a right click on a wall side, floor or ceiling
* (Room.jsx, store surfaceMenu), at the cursor; same card as the doors' parts menu (parts-menu.css). Shows the face's
* material and its TEXTURE TRANSFORM (store surfaceTransforms, synced, undoable):
* - ROTATION: any angle in degrees (slider + field), snapped to the rotation snap step when the rotation snap is on
*   (settings.rotationSnap, the objects' one: its chip here toggles it), plus 0 / 45 / 90 shortcuts. Rectangular
*   tiles can be laid turned or diagonal with one texture.
* - OFFSET: how far the pattern moves, right (X) and up (Y) as seen from the front (floors: seen from above with the
*   plan's top up), in cm; snapped to the grid snap step when the grid snap is on (settings.gridSnap), Reset = 0, 0.
*   E.g. to start a tile row exactly at a wall or a door.
* Closed by Esc, a press outside it, switching mode (workspaceSlice.setWorkspace) or when the face is gone. Not in XR.
*/
const NO_TRANSFORM = {};
const wrap = (degrees) => { const d = ((degrees % 360) + 360) % 360; return d > 180 ? d - 360 : d; }; // -> (-180, 180]

export default function SurfaceMenu() {
    const isXR = useSyncExternalStore(xrStore.subscribe, () => xrStore.getState().mode != null);
    const menu = useStore((state) => state.surfaceMenu);
    const setSurfaceMenu = useStore((state) => state.setSurfaceMenu);
    const level = useStore((state) => activeLevel(state.plan));
    const materialId = useStore((state) => (menu ? state.surfaces[menu.surfaceId] : null) ?? PLAIN_ID);
    const material = useMaterial(materialId);
    const transform = useStore((state) => (menu ? state.surfaceTransforms[menu.surfaceId] : null)) ?? NO_TRANSFORM;
    const rotation = transform.rotation ?? 0;
    const offset = transform.offset ?? [0, 0];
    const snap = useStore((state) => state.settings.rotationSnap);
    const step = useStore((state) => state.settings.rotationSnapStep);
    const gridSnap = useStore((state) => state.settings.gridSnap);
    const gridStep = useStore((state) => state.settings.gridSnapStep); // cm
    const label = menu ? surfaceLabel(menu.surfaceId, level) : null;
    useEffect(() => {
        if (menu == null) return undefined;
        const close = () => setSurfaceMenu(null);
        // capture: seen before the canvas' handlers can stop it; a press inside the menu keeps it open
        const onPress = (event) => { if (!event.target.closest?.('[data-surface-menu]')) close(); };
        const onKey = (event) => { if (event.key === 'Escape') close(); };
        document.addEventListener('pointerdown', onPress, true);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('pointerdown', onPress, true); document.removeEventListener('keydown', onKey); };
    }, [menu, setSurfaceMenu]);
    if (isXR || menu == null || label == null) return null;

    const apply = (degrees) => {
        if (!Number.isFinite(degrees)) return;
        const value = wrap(snap ? Math.round(degrees / step) * step : Math.round(degrees));
        useStore.getState().setSurfaceTransform(menu.surfaceId, { rotation: value });
    };
    // one offset axis (0 = X, 1 = Y) from a value in cm; stored in meters
    const applyOffset = (axis, centimeters) => {
        if (!Number.isFinite(centimeters)) return;
        const next = [...offset];
        next[axis] = (gridSnap ? Math.round(centimeters / gridStep) * gridStep : Math.round(centimeters)) / 100;
        useStore.getState().setSurfaceTransform(menu.surfaceId, { offset: next });
    };
    const offsetField = (axis, name) => (
        <label className="surface-menu-axis">
            <span>{name}</span>
            <input type="number" className="surface-menu-number" step={gridSnap ? gridStep : 1} aria-label={`Offset ${name}`}
                value={Math.round(offset[axis] * 100)} onChange={(event) => applyOffset(axis, Number(event.target.value))} />
            <span>cm</span>
        </label>
    );
    return (
        <div className="parts-menu" role="menu" aria-label={`${label} surface`} data-surface-menu
            style={{ left: `min(${menu.x}px, calc(100vw - 270px))`, top: `min(${menu.y}px, calc(100vh - 300px))` }}>
            <span className="parts-menu-title">{label}</span>
            <div className="parts-menu-row">
                <MaterialBall material={material} />
                <span className="parts-menu-label">Material</span>
                <span className="parts-menu-material">{material.name}</span>
            </div>
            <div className="surface-menu-rotation">
                <span className="parts-menu-label">Texture rotation</span>
                <div className="surface-menu-line">
                    <input type="range" min={-180} max={180} step={snap ? step : 1} value={rotation} aria-label="Texture rotation"
                        onChange={(event) => apply(Number(event.target.value))} />
                    <input type="number" className="surface-menu-number" value={rotation} step={snap ? step : 1} aria-label="Degrees"
                        onChange={(event) => apply(Number(event.target.value))} />
                    <span>°</span>
                </div>
                <div className="parts-menu-tabs surface-menu-chips">
                    {[0, 45, 90].map((degrees) => (
                        <button key={degrees} className={rotation === degrees ? 'is-active' : ''} onClick={() => useStore.getState().setSurfaceTransform(menu.surfaceId, { rotation: degrees })}>{degrees}°</button>
                    ))}
                    <button className={snap ? 'is-active' : ''} title="Rotation snap (also for the objects)"
                        onClick={() => useStore.getState().toggleRotationSnap()}>Snap {step}°</button>
                </div>
            </div>
            <div className="surface-menu-rotation">
                <span className="parts-menu-label">Texture offset</span>
                <div className="surface-menu-line">
                    {offsetField(0, 'X')}
                    {offsetField(1, 'Y')}
                    <div className="parts-menu-tabs surface-menu-chips">
                        <button onClick={() => useStore.getState().setSurfaceTransform(menu.surfaceId, { offset: [0, 0] })}>Reset</button>
                    </div>
                </div>
            </div>
        </div>
    );
}
