/*
* Bridge between the DOM and the 3D scene for the "+" menu (ui/catalog-menu/): where the center of the view
* meets the floor plane, in board meters [x, z] (null when it looks at the sky, or without a mounted scene).
* Answered by ViewGround.jsx inside the Board (desktop / mobile); models/spawnPoint.js decides whether that
* point is usable. With a screen point (clientX, clientY): the floor under it (catalog drag), null over a panel.
*/
let probe = null;

// Scene side: register (fn(clientX?, clientY?) -> [x, z] | null), or clear with null
export function setViewGroundProbe(fn) {
    probe = fn;
}

// DOM side
export const viewGroundPoint = (clientX, clientY) => probe?.(clientX, clientY) ?? null;

// The ROOM WALL under a screen point (catalog drag of wall pieces: plate, LED strip): { point, normal } in board
// space, null when the first thing under the pointer is not a wall (floor, furniture, sky, a panel)
let wallProbe = null;
export function setViewWallProbe(fn) {
    wallProbe = fn;
}
export const viewWallHit = (clientX, clientY) => wallProbe?.(clientX, clientY) ?? null;
