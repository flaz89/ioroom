import * as THREE from 'three';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { PivotControls } from '../controls/pivot-controls';
import { useStore } from '../../../store/appStore';
import { endLivePose, holdObject, isLockedByOther, publishLivePose, releaseObject } from '../../../sync/presence';
import { objectMeshes, objectTargets } from './objectMeshes';
import ObjectGhost from './ObjectGhost';

const GIZMO_SCALE = 2 / 3; // as SingleObject.jsx
const _box = new THREE.Box3();
const _part = new THREE.Box3();
const _toBoard = new THREE.Matrix4();
const _matrix = new THREE.Matrix4();
const _toCenter = new THREE.Matrix4();
const _fromCenter = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const snapValue = (value, step) => Math.round(value / step) * step;

// grid / rotation snap steps for a drag starting now (same settings as SingleObject.jsx), 0 = off
function snapSteps() {
    const { gridSnap, gridSnapStep, rotationSnap, rotationSnapStep } = useStore.getState().settings;
    return { gridStep: gridSnap ? gridSnapStep / 100 : 0, angleStep: rotationSnap ? THREE.MathUtils.degToRad(rotationSnapStep) : 0 };
}

// union of the meshes' bounds in board space (the group's parent), empty if none is mounted
function groupBox(ids, board) {
    board.updateMatrixWorld(true);
    _toBoard.copy(board.matrixWorld).invert();
    _box.makeEmpty();
    for (const id of ids) {
        const mesh = objectMeshes.get(id);
        if (mesh) _box.union(_part.setFromObject(mesh).applyMatrix4(_toBoard));
    }
    return _box;
}

/*
* Gizmo of a Shift+click MULTI-SELECTION (objects.multi, flatscreen designer): at the center of the volume of
* the selected pieces, it moves / rotates them as one rigid block (pose = center x delta x center^-1 x start).
* Alt + drag leaves copies where they were, like the single gizmo. Pieces held by another device at drag
* start stay put.
* Snap: the MOVE is snapped in grid steps (the block keeps its offsets from the grid) and the rotation in
* angle steps, only on the axes the drag changes.
* ponytail: no room-bounds check (only the floor limit), unlike the single gizmo.
*/
export default function GroupGizmo() {
    const multi = useStore((state) => state.objects.multi);
    const instances = useStore((state) => state.objects.instances);
    const invalidate = useThree((state) => state.invalidate);
    const groupRef = useRef();
    const matrix = useMemo(() => new THREE.Matrix4(), []);
    const dragRef = useRef(null); // { ids, start: Map id -> Matrix4, center: Vector3 } while dragging
    const [copies, setCopies] = useState(null); // data of the pieces copied by this Alt drag (holograms)

    // center of the volume, after every commit (the targets already hold the saved poses)
    useLayoutEffect(() => {
        const group = groupRef.current;
        if (!group?.parent || dragRef.current) return;
        const box = groupBox(multi, group.parent);
        if (box.isEmpty()) return;
        box.getCenter(group.position);
        invalidate();
    }, [multi, instances, invalidate]);

    const onDragStart = ({ altKey }) => {
        const ids = multi.filter((id) => !isLockedByOther(id) && objectTargets.has(id));
        const start = new Map(ids.map((id) => {
            const target = objectTargets.get(id);
            return [id, new THREE.Matrix4().compose(target.position, target.quaternion, target.scale)];
        }));
        dragRef.current = { ids, start, center: groupRef.current.position.clone(), ...snapSteps() };
        ids.forEach(holdObject);
        setCopies(altKey ? instances.filter((obj) => ids.includes(obj.id)) : null);
    };

    // local = the gizmo's delta around the center (its parent group has no rotation)
    const onDrag = (local) => {
        const drag = dragRef.current;
        if (!drag) return;
        if (drag.gridStep || drag.angleStep) {
            local.decompose(_position, _quaternion, _scale);
            if (drag.gridStep) {
                for (const axis of ['x', 'y', 'z']) {
                    if (Math.abs(_position[axis]) > 1e-6) _position[axis] = snapValue(_position[axis], drag.gridStep);
                }
            }
            if (drag.angleStep) {
                _euler.setFromQuaternion(_quaternion);
                for (const axis of ['x', 'y', 'z']) _euler[axis] = snapValue(_euler[axis], drag.angleStep);
                _quaternion.setFromEuler(_euler);
            }
            local.compose(_position, _quaternion, _scale);
            matrix.copy(local); // the gizmo's own matrix (already written by PivotControls): show the snapped pose
        }
        _toCenter.makeTranslation(drag.center.x, drag.center.y, drag.center.z);
        _fromCenter.makeTranslation(-drag.center.x, -drag.center.y, -drag.center.z);
        for (const id of drag.ids) {
            const target = objectTargets.get(id);
            if (!target) continue;
            _matrix.copy(_toCenter).multiply(local).multiply(_fromCenter).multiply(drag.start.get(id));
            _matrix.decompose(target.position, target.quaternion, target.scale);
            publishLivePose(id, target.position, target.quaternion, target.scale);
        }
    };

    const onDragEnd = () => {
        const drag = dragRef.current;
        dragRef.current = null;
        matrix.identity();
        if (!drag) return;
        const state = useStore.getState();
        // floor limit: the whole block goes up if a piece ended below the floor
        const lift = -Math.min(0, groupBox(drag.ids, groupRef.current.parent).min.y);
        const updates = {};
        for (const id of drag.ids) {
            const target = objectTargets.get(id);
            if (!target) continue;
            target.position.y += lift;
            updates[id] = {
                position: target.position.toArray(),
                rotation: [target.rotation.x, target.rotation.y, target.rotation.z],
                scale: target.scale.toArray()
            };
            releaseObject(id);
            endLivePose(id);
        }
        if (copies) state.duplicateObjects(drag.ids); // the store still has the poses before the drag
        state.updateObjects(updates);                 // same tick: one undo step
        setCopies(null);
    };

    return (
        <>
            <group ref={groupRef}>
                <PivotControls matrix={matrix} depthTest={false} scale={GIZMO_SCALE} disableScaling
                    onDragStart={onDragStart} onDrag={onDrag} onDragEnd={onDragEnd} />
            </group>
            {copies?.map((data) => <ObjectGhost key={data.id} data={data} />)}
        </>
    );
}
