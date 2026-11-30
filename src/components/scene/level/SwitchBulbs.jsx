import * as THREE from 'three';
import { useEffect, useState } from 'react';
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
* ponytail: sprites are not hit by XR rays (no raycaster.camera, like the ruler labels): desktop / touch only;
* a VR version needs camera-facing meshes.
*/
const SIZE = 0.05;      // height on screen (screen fraction)
const CELL = 128;       // px per button in the texture
const GAP = 1.2;        // button pitch, in button sizes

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
    const cursorId = `bulbs:${keys[0]}`;
    useEffect(() => () => setCursorHover(cursorId, false), [cursorId]);
    if (!wired) return null;
    const shown = wired.split('|').map((item) => item.split(':'));
    const pattern = shown.map(([, bit]) => bit).join('');
    const width = SIZE * GAP * shown.length;
    const hover = (on) => { setHovered(on); setCursorHover(cursorId, on); };
    return (
        <sprite position={anchor} scale={[width, SIZE, 1]} center={[0.5, -0.15]} renderOrder={20}
            raycast={spriteRaycast} pointerEventsOrder={2}
            onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
                event.stopPropagation();
                const index = Math.min(shown.length - 1, Math.floor((event.uv?.x ?? 0.5) * shown.length));
                useStore.getState().toggleLightOf(shown[index][0]);
            }}>
            {/* keyed: a new material per pattern (a texture swapped on a live material may not show on WebGPU) */}
            <spriteMaterial key={pattern} map={bulbsTexture(pattern)} transparent opacity={hovered ? 1 : 0.92}
                sizeAttenuation={false} depthTest={false} depthWrite={false} toneMapped={false} />
        </sprite>
    );
}
