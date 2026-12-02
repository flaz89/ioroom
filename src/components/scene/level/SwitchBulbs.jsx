import * as THREE from 'three';
import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import { useStore } from '../../../store/appStore';
import { isOn as isLightOn, lineOf } from '../../../wiring/lines';
import { setCursorHover } from '../sceneCursor';

/*
* LIGHT BUTTONS over a SELECTED switch (wall plate or catalog switch, SingleObject.jsx): one round button with a
* bulb per key that is on a line (wiring/lines.js), left to right like the keys; a click switches that line
* (store toggleLightOf), so nobody has to hit a 2 cm key. Amber = on.
* ONE sprite for all the buttons of a switch (a texture with N bulbs, cached per on/off pattern; the button
* clicked = event uv.x): constant size on screen (no size attenuation), drawn over everything, just above the
* switch, never overlapping at any distance; one draw call.
* XR: sprites are not hit by XR rays (no raycaster.camera, like the ruler labels), so there the same texture
* goes on an upright PLANE that turns around the vertical towards the eyes every frame and grows with the distance (XR_SIZE of it, never
* under XR_MIN_HEIGHT), so the controller / hand ray can press it.
*/
const SIZE = 0.05;      // height on screen (screen fraction)
const CELL = 128;       // px per button in the texture
const GAP = 1.2;        // button pitch, in button sizes
const XR_SIZE = 0.045;  // XR: button height per meter of distance from the eyes
const XR_MIN_HEIGHT = 0.05; // XR: never smaller than this (m)
const XR_LIFT = 0.02;   // XR: gap between the switch top and the buttons (m)

const _eye = new THREE.Vector3();
const _at = new THREE.Vector3();
const _parentQuaternion = new THREE.Quaternion();
const _yaw = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _scale = new THREE.Vector3();

const textures = new Map(); // on/off pattern ('10') -> CanvasTexture
function bulbsTexture(pattern) {
    if (textures.has(pattern)) return textures.get(pattern);
    const pitch = CELL * GAP;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(pitch * pattern.length);
    canvas.height = CELL;
    const ctx = canvas.getContext('2d');
    [...pattern].forEach((bit, i) => drawBulb(ctx, pitch * (i + 0.5), CELL / 2, bit === '1'));
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    textures.set(pattern, texture);
    return texture;
}

function drawBulb(ctx, cx, cy, on) {
    ctx.beginPath();
    ctx.arc(cx, cy, 58, 0, Math.PI * 2);
    ctx.fillStyle = on ? 'rgba(255, 170, 40, 0.95)' : 'rgba(16, 20, 48, 0.85)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = on ? 'rgba(255, 230, 180, 1)' : 'rgba(255, 255, 255, 0.55)';
    ctx.stroke();
    // bulb: glass, neck, base
    ctx.strokeStyle = on ? '#2a1a00' : '#ffffff';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy - 12, 22, Math.PI * 0.8, Math.PI * 2.2);
    ctx.lineTo(cx + 10, cy + 16);
    ctx.lineTo(cx - 10, cy + 16);
    ctx.closePath();
    if (on) { ctx.fillStyle = 'rgba(255, 245, 200, 0.9)'; ctx.fill(); }
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy + 26); ctx.lineTo(cx + 9, cy + 26);
    ctx.moveTo(cx - 6, cy + 35); ctx.lineTo(cx + 6, cy + 35);
    ctx.stroke();
}

// sprites need the camera to be hit (screen pointers have it)
function spriteRaycast(raycaster, intersects) {
    if (raycaster.camera != null) THREE.Sprite.prototype.raycast.call(this, raycaster, intersects);
}

// keys = wiring ids left to right (a plate's commands, or the switch itself); anchor = top center, object space
export default function SwitchBulbs({ keys, anchor }) {
    // keys on a line, with their state: "id:1|id:0"
    const wired = useStore((state) => keys.filter((id) => lineOf(state.lines, id) != null)
        .map((id) => `${id}:${isLightOn(state.lines, state.lightsOn, state.iot, id) ? 1 : 0}`).join('|'));
    const [hovered, setHovered] = useState(false);
    const isXR = useXR().mode != null;
    const planeRef = useRef();
    // XR: turned towards the eyes around the VERTICAL only (stays upright, never tilts or rolls with the head),
    // size from the distance (in world meters, whatever the board / object scale)
    useFrame(({ camera }) => {
        const plane = planeRef.current;
        if (plane == null || plane.parent == null) return;
        camera.getWorldPosition(_eye);
        plane.parent.localToWorld(_at.fromArray(anchor));
        _yaw.setFromAxisAngle(_up, Math.atan2(_eye.x - _at.x, _eye.z - _at.z));
        plane.parent.getWorldQuaternion(_parentQuaternion);
        plane.quaternion.copy(_parentQuaternion.invert()).multiply(_yaw);
        plane.parent.getWorldScale(_scale);
        const height = Math.max(XR_MIN_HEIGHT, _eye.distanceTo(_at) * XR_SIZE);
        plane.scale.set(height * GAP * plane.userData.count / _scale.x, height / _scale.y, 1);
        plane.position.fromArray(anchor).setY(anchor[1] + (XR_LIFT + height / 2) / _scale.y);
    });
    const cursorId = `bulbs:${keys[0]}`;
    useEffect(() => () => setCursorHover(cursorId, false), [cursorId]);
    if (!wired) return null;
    const shown = wired.split('|').map((item) => item.split(':'));
    const pattern = shown.map(([, bit]) => bit).join('');
    const width = SIZE * GAP * shown.length;
    const hover = (on) => { setHovered(on); setCursorHover(cursorId, on); };
    const click = (event) => {
        event.stopPropagation();
        const index = Math.min(shown.length - 1, Math.floor((event.uv?.x ?? 0.5) * shown.length));
        useStore.getState().toggleLightOf(shown[index][0]);
    };
    if (isXR) {
        return (
            <mesh ref={planeRef} userData={{ count: shown.length }} renderOrder={20} pointerEventsOrder={2}
                onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
                onPointerDown={(event) => event.stopPropagation()} onClick={click}>
                <planeGeometry />
                <meshBasicMaterial key={pattern} map={bulbsTexture(pattern)} transparent opacity={hovered ? 1 : 0.92}
                    depthTest={false} depthWrite={false} toneMapped={false} />
            </mesh>
        );
    }
    return (
        <sprite position={anchor} scale={[width, SIZE, 1]} center={[0.5, -0.15]} renderOrder={20}
            raycast={spriteRaycast} pointerEventsOrder={2}
            onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={click}>
            {/* keyed: a new material per pattern (a texture swapped on a live material may not show on WebGPU) */}
            <spriteMaterial key={pattern} map={bulbsTexture(pattern)} transparent opacity={hovered ? 1 : 0.92}
                sizeAttenuation={false} depthTest={false} depthWrite={false} toneMapped={false} />
        </sprite>
    );
}
