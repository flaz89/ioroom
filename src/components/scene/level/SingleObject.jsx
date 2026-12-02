import { PivotControls } from "../controls/pivot-controls";
import SelectionOutline from "../helpers/SelectionOutline";
import DragFootprint from "../helpers/DragFootprint";
import { isRayPointer, keepOverSurface, setYaw, startSurfaceDrag, TWIST_TO_YAW, twistAngle, twistWithDeadzone, updateSurfaceDrag } from "../controls/surfaceDrag";
import * as THREE from 'three'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { endLivePose, holdObject, isLockedByOther, publishLivePose, releaseObject, remotePoses, useObjectLock, useSelfColor } from "../../../sync/presence";
import { useHandle } from "@react-three/handle";
import { useStore } from "../../../store/appStore";
import { NotePin } from "../notes/Notes";
import { meshSpherecast } from "../controls/meshSpherecast";
import { objectMeshes, objectTargets } from "./objectMeshes";
import { setCursorGrabbing, setCursorHover } from "../sceneCursor";
import { isFixedPiece, useModel } from "../../../models/catalog";
import { roleOf } from "../../../models/grouping";
import { keyAt, keyWiringId, plateLayout, plateMaterials } from "../../../models/plate";
import SwitchBulbs from "./SwitchBulbs";
import ObjectGhost from "./ObjectGhost";
import { ledMaterials } from "../../../models/ledStrip";
import { proceduralGeometry } from "../../../models/procedural";
import { glowingMaterials, glowPoint, tintedMaterials, useModelMesh } from "../../../models/useModelMesh";
import { isOn as isLightOn, lineOf } from "../../../wiring/lines";
import { acceleratedRaycast } from "three-mesh-bvh";

function renderGeometry(type) {
  switch(type) {
    case 'boxGeometry':
      return <boxGeometry />;
    case 'planeGeometry':
      return <planeGeometry />;
    case 'sphereGeometry':
      return <sphereGeometry />;
    case 'capsuleGeometry':
      return <capsuleGeometry />;
    case 'cylinderGeometry':
      return <cylinderGeometry />;
    case 'circleGeometry':
      return <circleGeometry />;
    case 'donutGeometry':
      return <torusGeometry />;
    case 'knotGeometry':
      return <torusKnotGeometry />;
    default:
      console.warn(`"${type}" geometry doesn't exist, boxGeometry used`);
      return <boxGeometry />;
  }
}

// Reused temporaries (avoid allocations during drags)
const _box = new THREE.Box3();
const _matrix = new THREE.Matrix4();
const _previous = new THREE.Vector3();
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _startEuler = new THREE.Euler();
const _startQuaternion = new THREE.Quaternion();
const _startScale = new THREE.Vector3();

/*
* Snap steps for a drag that starts now: grid cell in board meters (real meters in the room and in
* the tabletop model) and rotation step in radians, 0 = that snap is off.
* Read from the store at drag start only, so changing the settings never re-renders every object.
*/
function currentSnapSteps() {
    const { gridSnap, gridSnapStep, rotationSnap, rotationSnapStep } = useStore.getState().settings;
    return {
        gridStep: gridSnap ? gridSnapStep / 100 : 0,
        yawStep: rotationSnap ? THREE.MathUtils.degToRad(rotationSnapStep) : 0
    };
}

const snapValue = (value, step) => Math.round(value / step) * step;

// Gizmo size (1 = drei default, in meters since the gizmo is not screen-fixed)
const GIZMO_SCALE = 2 / 3;

const _parentPosition = new THREE.Vector3();
const _parentScale = new THREE.Vector3();

/*
* Floor limit: lifts the object so its bounding box never goes below the floor of its parent
* (y = 0 of the board: the real floor at 1:1, the table surface in tabletop mode).
* Assumes the parent has yaw-only rotation and uniform scale (true for the board).
* body: the object whose bounds count (the mesh), so gizmo handles never affect the result.
*/
function clampAboveFloor(target, body) {
    target.updateMatrixWorld(true);
    _box.setFromObject(body);
    const parent = target.parent;
    const floorY = parent ? parent.getWorldPosition(_parentPosition).y : 0;
    if (_box.min.y >= floorY) return;
    const parentScale = parent ? parent.getWorldScale(_parentScale).y : 1;
    target.position.y += (floorY - _box.min.y) / parentScale; // world lift -> parent (local) units
}

// Handle rotate option for each pointer rotation mode (near grabs; ray drags use surfaceDrag.js).
// 'yaw' (tabletop): Handle does not rotate, the wrist twist turns the piece instead (see nearGrabYaw)
const HANDLE_ROTATE = { none: false, free: true, yaw: false };
const _up = new THREE.Vector3(0, 1, 0);
const _livePosition = new THREE.Vector3();
const _liveQuaternion = new THREE.Quaternion();
const _liveScale = new THREE.Vector3();
const _liveMatrix = new THREE.Matrix4();
const HOVER_TINT = 0.15;               // strength of the hover tint (emissive intensity)
// furniture: the glow goes through the color texture (useModelMesh.js tintedMaterials), so 1 = twice as bright.
// Lowered 05/11 (Flavio): the emissive is a light source for the desktop SSGI, at 3 (and 0.35 above) it painted
// the walls and chairs around in the user's color. Calibration knobs.
const MODEL_HOVER_TINT = .3;
// Virtual wiring: light source of a light that is on (no shadows: Quest 2), outline of the lights already
// on the switch whose lights are being picked
const LIGHT_COLOR = '#ffd9a0';
const LIGHT_INTENSITY = 6;   // to tune with the exposure
const LIGHT_DISTANCE = 6;    // m
// ponytail: the first MAX_LIGHT_SOURCES lights of the scene (instance order) carry a light, the others only
// glow; on or off they stay mounted (a light count change recompiles every material). Raise / lower after
// measuring on the Quest 2; nearest-to-the-viewer choice if scenes get many lamps.
const MAX_LIGHT_SOURCES = 8;
function isLightSourceOf(state, id) {
    let count = 0;
    for (const object of state.objects.instances) {
        // lamps from the catalog; LED strips have their own pool of area lights (LedAreaLights.jsx)
        const isLight = object.type === 'model' && state.libraryModels.some((model) => model.id === object.modelId && roleOf(model) === 'light');
        if (!isLight) continue;
        if (object.id === id) return true;
        if (++count >= MAX_LIGHT_SOURCES) return false;
    }
    return false;
}
const LINKED_COLOR = '#ffd166';
const HOVER_FALLBACK_COLOR = '#ffffff'; // hover tint without a shared room
// XR: a ray resting this long on a furniture piece selects it and opens its product card (xr-ui/VRObjectPanel.jsx)
const CARD_DWELL_MS = 1500;
// first-person XR, press on a FIXED piece (refused grab): grey outline for this long (not orange = selected, red = delete)
const FIXED_FLASH_COLOR = '#9aa0a6';
const FIXED_FLASH_MS = 500;
const PART_SPEED = 8; // 1/s: easing of a moving part (backrest, armrest) towards rest / moved
const REMOTE_FOLLOW_RATE = 20; // 1/s: how fast an object follows another device's drag (higher = snappier)
const _twist = new THREE.Quaternion();

/*
* Tabletop NEAR grab: yaw from the wrist twist around the grabbing hand's forward axis (same rule and
* dead zone as the controller rays in surfaceDrag.js), the piece stays upright. `grab` is captured at
* grab start: { reference (pointer quaternion^-1), axis (world forward), yaw (start yaw), yawStep }.
*/
function nearGrabYaw(grab, pointerQuaternion) {
    _twist.multiplyQuaternions(pointerQuaternion, grab.reference);
    const yaw = grab.yaw - TWIST_TO_YAW * twistWithDeadzone(twistAngle(_twist, grab.axis));
    return grab.yawStep > 0 ? Math.round(yaw / grab.yawStep) * grab.yawStep : yaw;
}

/*
* A placed object. Hierarchy (kept stable, so drags never remount the mesh):
*
*   group (targetRef)  <- owns the transform saved in the store; moved by grab/drag
*   └─ PivotControls   <- flatscreen gizmo; its inner matrix is a delta, reset to identity on commit
*      ├─ mesh (meshRef) <- click to select, press + drag (mouse) / grip (controller) / pinch (hand) to grab
*      └─ NotePin...     <- post-it notes stuck on the object (object local space, see scene/notes/Notes.jsx)
*
* Two kinds of objects share this component: PRIMITIVES (data.geometryType, own geometry and material) and
* catalog FURNITURE (data.modelId + data.variantId): the GLB as one geometry with a group per material,
* shared by every copy (models/useModelMesh.js), a placeholder box while it loads; real size, so the gizmo
* never scales it (plan KTD13).
*/
/*
* A MOVING PART of a catalog piece (sliding backrest, armrest: models/loadModel.js), child of the piece's
* mesh: same geometry space, so it follows every drag and the piece's bounds include it. Eases to rest or
* to rest + slide (`moved`, instance field). A click moves it only if the piece was ALREADY selected when
* pressed (the first click selects the sofa, the next ones move parts: selecting from the backrest never
* slides it), never after a drag of the piece, never in the Builder, with the ruler / post-it tools, or
* while another device holds it. Presses bubble to the piece's mesh, so grabbing a part grabs the piece.
* Notes and ruler anchors skip parts (no userData.objectId): they go to the body or the room behind.
*/
function MovingPart({ part, moved, objectId, targetRef, material, outline }) {
    const meshRef = useRef();
    const progress = useRef(moved ? 1 : 0); // first seen: already in place, no animation on load
    const placed = useRef(false);            // position written for this part (then only while moving)
    useEffect(() => { placed.current = false; }, [part]); // mirrored: the slide flipped
    const press = useRef(null);
    const setObjectPart = useStore((state) => state.setObjectPart);
    useFrame((_state, delta) => {
        const goal = moved ? 1 : 0;
        if (progress.current === goal && placed.current) return;
        progress.current += (goal - progress.current) * (1 - Math.exp(-delta * PART_SPEED));
        if (Math.abs(goal - progress.current) < 1e-4) progress.current = goal;
        meshRef.current.position.fromArray(part.slide).multiplyScalar(progress.current);
        placed.current = true;
    });
    const onPointerDown = () => {
        press.current = { selected: useStore.getState().objects.selectedId === objectId, at: targetRef.current.position.clone() };
    };
    const onClick = (event) => {
        const state = useStore.getState();
        const wasSelected = press.current?.selected;
        const dragged = press.current == null || press.current.at.distanceTo(targetRef.current.position) > 1e-3;
        press.current = null;
        // tour: nothing to select first, the click moves the part (workspaceSlice.js)
        if ((!wasSelected && state.workspace !== 'tour') || dragged || state.workspace === 'builder' || state.notes.placing || state.measures.active || isLockedByOther(objectId)) return;
        event.stopPropagation();
        setObjectPart(objectId, part.name, !moved);
    };
    return (
        <mesh ref={meshRef} geometry={part.geometry} material={material} dispose={null}
            raycast={acceleratedRaycast} spherecast={meshSpherecast} castShadow receiveShadow
            onPointerDown={onPointerDown} onClick={onClick}>
            {outline && <SelectionOutline key={`${outline.key}${part.geometry.uuid}`} color={outline.color} thickness={outline.thickness} />}
        </mesh>
    );
}

export default function SingleObject({ data, notes, showPivot, pointerRotation, nearGrabFootprint }) {

    const targetRef = useRef();
    const meshRef = useRef();
    const pivotRef = useRef(); // PivotControls inner group, its matrix holds the gizmo drag delta

    const getThree = useThree((state) => state.get);
    const selectObject = useStore((state) => state.selectObject);
    const selectedId = useStore((state) => state.objects.selectedId);
    const updateObject = useStore((state) => state.updateObject);
    const setGrabbedObject = useStore((state) => state.setGrabbedObject);
    // Shift+click multi-selection: outlined, moved by the group gizmo (GroupGizmo.jsx), never by its own
    const inGroup = useStore((state) => state.objects.multi.includes(data.id));
    const isSelected = data.id === selectedId || inGroup;
    const isDeleteArmed = useStore((state) => state.objects.deleteArmed);
    // Shared rooms: color of the other device holding this object (locked here), null when free
    const lockColor = useObjectLock(data.id);
    // HOVER: a RAY pointer (mouse, controller/hand ray) is over the object -> tinted with this device's
    // presence color (the color others see for it; neutral white without a room). Never from near
    // pointers (grip/touch), never on the selected object or while it is held here, never on objects
    // locked by others.
    const [isHovered, setIsHovered] = useState(false);
    const hoverColor = useSelfColor() ?? HOVER_FALLBACK_COLOR;
    // catalog furniture: shared geometry and variant materials (placeholder box while loading / unknown)
    const isModel = data.modelId != null;
    const model = useModel(data.modelId);
    const modelMesh = useModelMesh(model, data.variantId, data.mirrored);
    // VIRTUAL WIRING (wiring/lines.js, store/slices/wiringSlice.js): lights glow when their line (or
    // themselves, out of any line) is on; each light has its own light source, MAX_LIGHT_SOURCES in the scene
    // built-in PROCEDURAL pieces (models/procedural.js): the wall plate (models/plate.js), a switch whose every
    // command key is its own switch in the wiring, and the LED strip (models/ledStrip.js), a light
    const isPlate = data.type === 'plate';
    const isLed = data.type === 'led';
    const procGeo = proceduralGeometry(data);
    const role = isPlate ? 'switch' : isLed ? 'light' : roleOf(model);
    // light buttons over the selected switch (SwitchBulbs.jsx): its keys left to right, above its top center
    const showBulbs = useStore((state) => role === 'switch' && state.objects.selectedId === data.id && state.workspace !== 'builder');
    const bulbs = useMemo(() => {
        if (!showBulbs) return null;
        if (isPlate) {
            const layout = plateLayout(data.commands, data.sockets);
            const keys = layout?.slots.filter((slot) => slot.kind === 'command').map((slot) => keyWiringId(data.id, slot.key)) ?? [];
            return { keys, anchor: [0, (layout?.height ?? 0) + 0.005, (layout?.depth ?? 0) / 2] };
        }
        const geometry = modelMesh.geometry;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        const { min, max } = geometry.boundingBox;
        return { keys: [data.id], anchor: [(min.x + max.x) / 2, max.y + 0.005, max.z] };
    }, [showBulbs, isPlate, data.commands, data.sockets, data.id, modelMesh.geometry]);
    const isOn = useStore((state) => role === 'light' && isLightOn(state.lines, state.lightsOn, state.iot, data.id));
    const isLightSource = useStore((state) => role === 'light' && isLightSourceOf(state, data.id));
    // while a switch picks its lights: the lights already on its line are outlined
    const isLinked = useStore((state) => role === 'light' && state.linkingSwitch != null
        && lineOf(state.lines, state.linkingSwitch)?.lights.includes(data.id) === true);
    const pressRef = useRef(null); // at press: was the object selected, where it was (a drag is no click)
    // true while a grab started on a locked object (or lost the tie): the grab does nothing until released
    const blockedGrabRef = useRef(false);
    // first-person XR ('free'): a FIXED piece is never grabbed; trying flashes a grey outline (FIXED_FLASH_MS)
    const [fixedFlash, setFixedFlash] = useState(false);
    const fixedFlashTimer = useRef();
    useEffect(() => () => clearTimeout(fixedFlashTimer.current), []);
    const refuseFixedGrab = () => {
        if (pointerRotation !== 'free' || !isFixedPiece(useStore.getState(), data.id)) return false;
        setFixedFlash(true);
        clearTimeout(fixedFlashTimer.current);
        fixedFlashTimer.current = setTimeout(() => setFixedFlash(false), FIXED_FLASH_MS);
        return true;
    };

    // true while the object itself is grabbed: the gizmo is hidden and comes back on release
    // false, or how it is grabbed: 'ray' (mouse, controller/hand ray) / 'near' (grip or pinch touching it)
    const [isGrabbing, setIsGrabbing] = useState(false);
    // Active surface drag (mouse / controller ray / hand ray), null for near grabs (see surfaceDrag.js)
    const surfaceDragRef = useRef(null);
    // Tabletop near grab: wrist twist reference (see nearGrabYaw), null otherwise
    const nearGrabRef = useRef(null);
    // Last pointer event of the current drag, re-used on frames without pointer movement
    const lastEventRef = useRef(null);
    // true while the gizmo is dragged (shows the footprint)
    const [isGizmoDragging, setIsGizmoDragging] = useState(false);
    // Footprint inputs, read every frame: the current support (walls show the dots behind the object)
    const getSupportNormal = () => surfaceDragRef.current?.supportNormal ?? null;

    // Clamp to the floor and save the target transform as the single source of truth
    const commitTransform = () => {
        const target = targetRef.current;
        clampAboveFloor(target, meshRef.current);
        updateObject(data.id, {
            position: target.position.toArray(),
            rotation: [target.rotation.x, target.rotation.y, target.rotation.z],
            scale: target.scale.toArray()
        });
    };

    // CLICK on mesh
    const handleClick = (event) => {
        event.stopPropagation();
        const state = useStore.getState();
        const press = pressRef.current;
        pressRef.current = null;
        if (state.notes.placing) return; // the press sticks a post-it note (scene/notes/Notes.jsx)
        if (state.measures.active) return; // the click places a ruler point (scene/measure/Measures.jsx)
        if (state.workspace === 'builder') return; // furniture is locked while building (workspaceSlice.js)
        // linking lights to a switch (its card): a light joins / leaves its line, anything else is ignored
        if (state.linkingSwitch) {
            if (role === 'light' && data.id !== state.linkingSwitch) state.linkLight(data.id);
            return;
        }
        if (press?.toggled) return; // a switch turned its line on / off (release, below)
        if (event.shiftKey && state.workspace === 'designer') state.toggleSelection(data.id);
        else selectObject(data.id);
    };

    // The camera controls (CameraControls) listen to raw DOM events and would start orbiting on the same press that
    // starts a grab: lock it on press, unlock on release (also covers a click without drag).
    // Registered with addEventListener (not onPointerDown props) because pmndrs pointer events
    // ignore R3F prop handlers on objects that already have three.js listeners (Handle uses them),
    // and in a layout effect so they run before useHandle binds its own listeners.
    // read by the listeners below (bound once, before useHandle's: see above)
    const dwellRef = useRef({});
    useLayoutEffect(() => { dwellRef.current = { pointerRotation, isModel, id: data.id, role, plate: isPlate ? plateLayout(data.commands, data.sockets) : null }; });
    useLayoutEffect(() => {
        const mesh = meshRef.current;
        const setOrbitEnabled = (enabled) => {
            const controls = getThree().controls; // CameraControls (makeDefault)
            if (controls) controls.enabled = enabled;
        };
        const lock = () => setOrbitEnabled(false);
        const unlock = () => setOrbitEnabled(true);
        // ray pointers only (mouse, controller/hand ray): a hand or controller touching the object never tints it
        // XR (not the mouse): a ray resting CARD_DWELL_MS on the SELECTED catalog piece opens its card (an
        // unselected piece never does); a press, leaving or a grab in the meantime cancels it, the release
        // starts it again (select with a click, keep pointing = card)
        let dwell;
        const cancelDwell = () => clearTimeout(dwell);
        const startDwell = () => {
            cancelDwell();
            if (dwellRef.current.pointerRotation === 'none' || !dwellRef.current.isModel) return;
            dwell = setTimeout(() => {
                const state = useStore.getState();
                if (state.objects.selectedId !== dwellRef.current.id) return;
                if (state.objects.grabbedId != null || state.workspace === 'builder' || state.notes.placing || state.measures.active) return;
                state.showPanel('object');
            }, CARD_DWELL_MS);
        };
        const enter = (event) => {
            if (!isRayPointer(event)) return;
            setIsHovered(true);
            startDwell();
        };
        const rearm = (event) => { if (isRayPointer(event)) startDwell(); };
        const leave = (event) => { if (isRayPointer(event)) { setIsHovered(false); cancelDwell(); } };
        const recordPress = () => {
            pressRef.current = { selected: useStore.getState().objects.selectedId === dwellRef.current.id, at: targetRef.current.position.clone() };
        };
        // A SWITCH on a line: a click (press + release without moving it) turns the line on / off once the
        // switch is selected (designer: the first click selects, like moving parts) or at once in the tour.
        // On the release: a grabbed object gets no click event (useHandle holds the pointer).
        // Wall plate: the key under the pointer (its own line); plate, sockets and blanks switch nothing.
        const release = (event) => {
            const press = pressRef.current;
            const state = useStore.getState();
            if (press == null || dwellRef.current.role !== 'switch' || press.at.distanceTo(targetRef.current.position) > 1e-3) return;
            if (!press.selected && state.workspace !== 'tour') return;
            if (state.workspace === 'builder' || state.notes.placing || state.measures.active || state.linkingSwitch) return;
            const { plate, id } = dwellRef.current;
            const key = plate && event.point ? keyAt(plate, mesh.worldToLocal(event.point.clone()).x) : null;
            const wiringId = plate ? (key == null ? null : keyWiringId(id, key)) : id;
            if (wiringId == null || !lineOf(state.lines, wiringId)) return;
            press.toggled = true;
            state.toggleLightOf(wiringId);
        };
        mesh.addEventListener('pointerdown', recordPress); // before useHandle's grab, which selects
        mesh.addEventListener('pointerup', release);
        mesh.addEventListener('pointerdown', cancelDwell);
        mesh.addEventListener('pointerdown', lock);
        mesh.addEventListener('pointerup', unlock);
        mesh.addEventListener('pointerup', rearm);
        mesh.addEventListener('pointercancel', unlock);
        mesh.addEventListener('pointerenter', enter);
        mesh.addEventListener('pointerleave', leave);
        return () => {
            mesh.removeEventListener('pointerdown', lock);
            mesh.removeEventListener('pointerup', unlock);
            mesh.removeEventListener('pointerup', rearm);
            mesh.removeEventListener('pointercancel', unlock);
            mesh.removeEventListener('pointerenter', enter);
            mesh.removeEventListener('pointerleave', leave);
            mesh.removeEventListener('pointerdown', cancelDwell);
            mesh.removeEventListener('pointerdown', recordPress);
            mesh.removeEventListener('pointerup', release);
            cancelDwell();
        };
    }, [getThree]);

    // End of a grab: reset the drag state, release the lock, save the transform unless the grab was blocked
    const endGrab = (commit) => {
        surfaceDragRef.current = null;
        nearGrabRef.current = null;
        lastEventRef.current = null;
        setGrabbedObject(null);
        setIsGrabbing(false);
        releaseObject(data.id);
        if (commit) commitTransform();
    };

    // Back to the transform saved in the store (a blocked grab must leave no trace)
    const restoreSavedTransform = (target) => {
        target.position.fromArray(data.position);
        target.rotation.set(data.rotation[0], data.rotation[1], data.rotation[2]);
        target.scale.fromArray(data.scale);
    };

    // GRAB: free movement with mouse/controller/hand. pointerRotation: 'free' (XR 1:1) follows the
    // controller/hand rotation, 'yaw' (tabletop) keeps pieces upright, 'none' (flatscreen: a mouse ray would spin it).
    // - Ray pointers (mouse, controller ray, hand-ray pinch): surfaceDrag.js — the object slides over the
    //   surfaces under the ray (floor, walls, ceiling, other objects), always upright.
    // - Near pointers (grip/pinch touching the object): rigid attachment computed by Handle.
    useHandle(targetRef, {
        handle: meshRef,
        // post-it placing mode (scene/notes/Notes.jsx): the press sticks a note, it never grabs
        // builder / tour modes (workspaceSlice.js): furniture is locked (only the designer moves it)
        // fixed pieces in first-person XR: refused (selection still works: handleClick)
        // Shift: the press is a multi-selection click (handleClick), never a grab
        filter: (event) => !event.shiftKey && !useStore.getState().notes.placing && !useStore.getState().measures.active && !useStore.getState().linkingSwitch
            && useStore.getState().workspace === 'designer' && !refuseFixedGrab(),
        translate: true,
        rotate: HANDLE_ROTATE[pointerRotation],
        scale: false,
        multitouch: false,
        // apply() every frame while held, even with a still pointer: surface snap dwell times and
        // smoothing must keep progressing (see surfaceDrag.js)
        alwaysUpdate: true,
        apply: (state, target) => {
            // LOCK: held by another device (at press, or a simultaneous grab lost the tie): ignore this grab,
            // put the object back to its saved transform and never commit it
            if (blockedGrabRef.current || isLockedByOther(data.id)) {
                if (!blockedGrabRef.current && !state.first) {
                    // lost the tie mid-drag: stop owning and publishing, the winner's pose takes over
                    restoreSavedTransform(target);
                    releaseObject(data.id);
                    endLivePose(data.id);
                }
                blockedGrabRef.current = !state.last;
                if (state.last && !state.first) endGrab(false);
                return;
            }
            if (state.first) {
                holdObject(data.id);
                selectObject(data.id);
                setGrabbedObject(data.id);
                setIsGrabbing(isRayPointer(state.event) ? 'ray' : 'near');
                surfaceDragRef.current = isRayPointer(state.event)
                    ? startSurfaceDrag(state.event, target, meshRef.current, currentSnapSteps())
                    : null;
                const pointerQuaternion = state.event?.pointerQuaternion;
                nearGrabRef.current = !isRayPointer(state.event) && pointerRotation === 'yaw' && pointerQuaternion
                    ? {
                        reference: pointerQuaternion.clone().invert(),
                        axis: new THREE.Vector3(0, 0, -1).applyQuaternion(pointerQuaternion),
                        yaw: 2 * Math.atan2(target.quaternion.y, target.quaternion.w), // upright: exact (euler y is not past 90°)
                        yawStep: currentSnapSteps().yawStep
                    }
                    : null;
            }
            if (state.event) lastEventRef.current = state.event;
            if (surfaceDragRef.current) {
                // never on the press itself (a click to select must not move the object), then every frame
                const event = state.event ?? lastEventRef.current;
                if (event && !state.first && !state.last) {
                    updateSurfaceDrag(surfaceDragRef.current, event, target, meshRef.current, performance.now());
                }
            } else {
                _previous.copy(target.position);
                target.position.copy(state.current.position);
                target.quaternion.copy(state.current.quaternion);
                // tabletop: the wrist twist turns the piece (pointer quaternion of the last move event)
                const pointerQuaternion = (state.event ?? lastEventRef.current)?.pointerQuaternion;
                if (nearGrabRef.current && pointerQuaternion) {
                    setYaw(target, nearGrabYaw(nearGrabRef.current, pointerQuaternion));
                }
                // room bounds (ray drags do it inside)
                keepOverSurface(target, meshRef.current, _previous);
            }
            clampAboveFloor(target, meshRef.current); // live floor limit while dragging
            if (state.last) endGrab(true);
        }
    });

    // Unmounted while held (deleted, room left): release the lock
    useEffect(() => () => releaseObject(data.id), [data.id]);
    // ruler measures anchored on this object follow its live mesh (objectMeshes.js)
    useEffect(() => {
        const mesh = meshRef.current;
        const target = targetRef.current;
        objectMeshes.set(data.id, mesh);
        objectTargets.set(data.id, target);
        return () => {
            if (objectMeshes.get(data.id) === mesh) objectMeshes.delete(data.id);
            if (objectTargets.get(data.id) === target) objectTargets.delete(data.id);
        };
    }, [data.id]);

    /*
    * LIVE SYNC (shared rooms, see sync/presence.js):
    * - while this device drags the object (grab or gizmo), its board-space pose is published every frame
    *   (gizmo: target x gizmo delta, the same pose committed on release);
    * - otherwise, while another device drags it, the object eases towards the received pose. On release
    *   the saved scene update sets the final transform through the data props.
    */
    const isDraggingHere = isGrabbing !== false || isGizmoDragging;

    // Mouse cursor (sceneCursor.js): hand while hovered, closed hand while this object is dragged here
    useEffect(() => {
        setCursorHover(data.id, isHovered);
        setCursorGrabbing(data.id, isDraggingHere);
    }, [data.id, isHovered, isDraggingHere]);
    useEffect(() => () => {
        setCursorHover(data.id, false);
        setCursorGrabbing(data.id, false);
    }, [data.id]);
    useFrame((_state, delta) => {
        const target = targetRef.current;
        if (target == null) return;
        if (isDraggingHere && !blockedGrabRef.current) {
            _liveMatrix.compose(target.position, target.quaternion, target.scale);
            if (pivotRef.current) _liveMatrix.multiply(pivotRef.current.matrix);
            _liveMatrix.decompose(_livePosition, _liveQuaternion, _liveScale);
            publishLivePose(data.id, _livePosition, _liveQuaternion, _liveScale);
            return;
        }
        const remote = remotePoses.get(data.id);
        if (remote == null) return;
        const follow = 1 - Math.exp(-delta * REMOTE_FOLLOW_RATE);
        target.position.lerp(_livePosition.fromArray(remote.p), follow);
        target.quaternion.slerp(_liveQuaternion.fromArray(remote.q), follow);
        target.scale.lerp(_liveScale.fromArray(remote.s), follow);
    });
    // Drag over on this device: stop sharing the live pose
    useEffect(() => {
        if (!isDraggingHere) endLivePose(data.id);
    }, [isDraggingHere, data.id]);

    // GIZMO drag start: footprint on, remember the snap step and the start pose (to snap only moved axes)
    const gizmoDragRef = useRef(null); // { gridStep, yawStep, start: Matrix4 } while the gizmo is dragged
    // Alt + gizmo drag: a copy stays where the object was (hologram meanwhile, added on release: one undo step)
    const [isCopying, setIsCopying] = useState(false);
    const handlePivotDragStart = ({ altKey }) => {
        const target = targetRef.current;
        setIsCopying(altKey === true);
        gizmoDragRef.current = {
            ...currentSnapSteps(),
            start: new THREE.Matrix4().compose(target.position, target.quaternion, target.scale)
        };
        setIsGizmoDragging(true);
        holdObject(data.id);
    };

    /*
    * GIZMO drag (every move, after PivotControls wrote its delta): grid snap. The full pose (target
    * x delta) is snapped in board space, only on the axes/angles this drag actually changed (an arrow
    * moves one axis, a plane two), then written back as a delta. PivotControls recomputes the delta
    * from the drag start every move, so snapping never accumulates.
    */
    const handlePivotDrag = () => {
        const target = targetRef.current;
        const pivot = pivotRef.current;
        const drag = gizmoDragRef.current;
        if (!target || !pivot || !drag || (!drag.gridStep && !drag.yawStep)) return;
        _matrix.compose(target.position, target.quaternion, target.scale).multiply(pivot.matrix);
        _matrix.decompose(_position, _quaternion, _scale);
        drag.start.decompose(_previous, _startQuaternion, _startScale);
        for (const axis of ['x', 'y', 'z']) {
            if (drag.gridStep && Math.abs(_position[axis] - _previous[axis]) > 1e-6) _position[axis] = snapValue(_position[axis], drag.gridStep);
        }
        _euler.setFromQuaternion(_quaternion);
        _startEuler.setFromQuaternion(_startQuaternion);
        for (const axis of ['x', 'y', 'z']) {
            if (drag.yawStep && Math.abs(_euler[axis] - _startEuler[axis]) > 1e-6) _euler[axis] = snapValue(_euler[axis], drag.yawStep);
        }
        _quaternion.setFromEuler(_euler);
        _matrix.compose(_position, _quaternion, _scale);
        // back to a delta relative to the target: delta = target^-1 x snapped pose
        pivot.matrix.compose(target.position, target.quaternion, target.scale).invert().multiply(_matrix);
    };

    // GIZMO drag end: bake the gizmo delta into the target, reset the delta, then save
    const handlePivotDragEnd = () => {
        gizmoDragRef.current = null;
        setIsGizmoDragging(false);
        releaseObject(data.id);
        if (isCopying) useStore.getState().duplicateObjects([data.id]); // data = the pose before the drag
        setIsCopying(false);
        const target = targetRef.current;
        const pivot = pivotRef.current;
        if (!target || !pivot) return;
        _matrix.compose(target.position, target.quaternion, target.scale).multiply(pivot.matrix);
        _matrix.decompose(target.position, target.quaternion, target.scale);
        pivot.matrix.identity();
        // room bounds: a gizmo drag that ends outside the surfaces goes back to the saved position
        keepOverSurface(target, meshRef.current, _previous.fromArray(data.position));
        commitTransform();
    };

    // Identity delta for the gizmo; PivotControls mutates it in place while dragging
    const pivotMatrix = useMemo(() => new THREE.Matrix4(), []);

    // locked by another device: its color; else selected: orange, red = VR delete gesture armed.
    // Keyed by the geometry (in the JSX): the outline follows the furniture's placeholder -> GLB swap
    const outline = lockColor != null ? { key: 'lock', color: lockColor, thickness: 3 }
        : fixedFlash ? { key: 'fixed', color: FIXED_FLASH_COLOR, thickness: 3 }
        : isSelected ? { key: 'selected', color: isDeleteArmed ? 'red' : 'orange', thickness: 2 }
        : isLinked ? { key: 'linked', color: LINKED_COLOR, thickness: 2 }
        : null;
    const showHover = isHovered && !isSelected && isGrabbing === false && !isGizmoDragging && lockColor == null;
    // furniture: shared geometry / materials as props, never disposed by React (tinted copies while hovered);
    // raycasts walk the geometry's BVH (loadModel.js; the placeholder box has none: plain three.js raycast)
    const bodyMaterials = isModel && isOn ? glowingMaterials(modelMesh.materials, model.glow) : modelMesh.materials;
    const procMats = isPlate ? plateMaterials(data.finish) : isLed ? ledMaterials(isOn, data.kelvin) : null;
    const modelProps = procGeo ? {
        geometry: procGeo,
        material: showHover ? tintedMaterials(procMats, hoverColor, HOVER_TINT) : procMats,
        dispose: null
    } : isModel && {
        geometry: modelMesh.geometry,
        material: showHover ? tintedMaterials(bodyMaterials, hoverColor, MODEL_HOVER_TINT) : bodyMaterials,
        raycast: acceleratedRaycast,
        dispose: null
    };

    return (
        <>
        <group
            ref={targetRef}
            position={data.position}
            rotation={data.rotation}
            scale={data.scale}
        >
            <PivotControls
                ref={pivotRef}
                matrix={pivotMatrix}
                enabled={showPivot && data.id === selectedId && !inGroup && !isGrabbing && lockColor == null}
                depthTest={false}
                scale={GIZMO_SCALE}
                disableScaling={isModel || procGeo != null}
                anchor={[0, 0, 0]}
                onDragStart={handlePivotDragStart}
                onDrag={handlePivotDrag}
                onDragEnd={handlePivotDragEnd}
            >
                <mesh
                    ref={meshRef}
                    userData={{ objectId: data.id }} // post-it placing: which object a note sticks on
                    // XR touch/grab: distance to the real surface, not the bounding box (notes on curved objects)
                    spherecast={meshSpherecast}
                    castShadow
                    receiveShadow
                    onClick={handleClick}
                    {...modelProps}
                >
                    {!isModel && !procGeo && renderGeometry(data.geometryType)}
                    {/* hover overlay: emissive tint, so it shows on any base color and in any lighting */}
                    {!isModel && !procGeo && <meshStandardMaterial
                        color={data.color}
                        emissive={showHover ? hoverColor : '#000000'}
                        emissiveIntensity={HOVER_TINT}
                    />}
                    {outline && <SelectionOutline key={`${outline.key}${(procGeo ?? modelMesh.geometry).uuid}`} color={outline.color} thickness={outline.thickness} />}
                    {/* always mounted, 0 when off: adding / removing a light recompiles every material */}
                    {/* LED strip light: a pooled area light (LedAreaLights.jsx), not mounted here */}
                    {isLightSource && isModel && modelMesh.loaded && (
                        <pointLight position={glowPoint(modelMesh.geometry, modelMesh.materials, model.glow)}
                            color={LIGHT_COLOR} intensity={isOn ? LIGHT_INTENSITY : 0} distance={LIGHT_DISTANCE} decay={2} />
                    )}
                    {isModel && modelMesh.parts.map((part) => (
                        <MovingPart key={part.name} part={part} moved={data.moved?.[part.name] === true} objectId={data.id}
                            targetRef={targetRef} outline={outline}
                            material={showHover ? tintedMaterials(part.materials, hoverColor, MODEL_HOVER_TINT) : part.materials} />
                    ))}
                </mesh>
                {notes.map((note) => <NotePin key={note.id} note={note} objectScale={data.scale} />)}
                {bulbs && <SwitchBulbs keys={bulbs.keys} anchor={bulbs.anchor} />}
            </PivotControls>
        </group>
        {isCopying && <ObjectGhost data={data} />}
        {/* where the object is / will land while it is moved (sibling: lives in board space) */}
        {(isGizmoDragging || isGrabbing === 'ray' || (isGrabbing === 'near' && nearGrabFootprint)) && (
            <DragFootprint
                targetRef={targetRef}
                bodyRef={meshRef}
                getSupportNormal={getSupportNormal}
            />
        )}
        </>
    );
}
