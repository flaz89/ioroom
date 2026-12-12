/*
* FLOOR PLAN as data (store `plan`, saved in the environment: sync/roomSync.js, Y.Map "plan").
*
* plan: { levels: [level] } — one level for now; the model is ready for several (multi-storey projects,
*   worked on one level at a time, the others shown as a hologram later).
* level: { id, name, elevation (m), wallHeight (m), floors: [floor], walls: [wall] }
* floor: { id, points: [[x, z]], elevation? (m above the level's 0, default 0: setFloorElevation) }
* level.ceilings? : [ceiling], ceiling: { id, points: [[x, z]], height? (m above the level's 0, default the
*   level's wallHeight: setCeilingHeight; the EAVE height of a pitched one), roof? ({ ridgeHeight, eaves }:
*   a pitched ceiling, see setCeilingRoof / roofFacets) }. Floors and ceilings are both AREAS (polygons drawn with the same
*   tool): addFloor / moveFloorVertex / removeFloor / floorAt / fillRoom take the collection `key`
*   ('floors' default | 'ceilings').
* floor: { id, points: [[x, z], ...] } — polygon (room space, meters); its id is the face id of its surface.
* wall:  { id, name?, a: [x, z], b: [x, z], thickness, height?, align? }
*   a -> b is the wall's drawn line. align undefined: the line is the INNER face (the side the room sees)
*   and the thickness grows on the side of the normal (dz, -dx) / length; align 'center': the line is the
*   wall's axis (half thickness each side); align 'right': the line is the OUTER face, the thickness grows
*   towards -normal (setWallJustify moves the line between the three keeping the wall in place). Walls sharing
*   an end point are mitered face by face
*   (wallFootprint), so they meet cleanly at any angle; a free end is closed by an end face.
*   Face ids: '<wall id>:inner' | ':outer' | ':edge' (top and free ends).
*   openings?: [opening] — doors / windows cut in the wall (see OPENINGS below).
* level.underlay?: background drawing traced in the builder (see UNDERLAY below).
* level.playerStart?: { p: [x, z], yaw } where the tour (first / third person) and VR / AR sessions start, facing
*   yaw (0 = towards -Z, three's rotation about +Y); placed in the Designer (setPlayerStart).
* ponytail: one level for now.
*
* MODULES (this file only re-exports them, import from here): walls.js, openings.js, underlay.js,
* floors.js (floors, ceilings as areas, rooms), roof.js (ceilings, pitched roofs), roofOpenings.js
* (dormers, roof holes), geom.js (vector helpers).
*/
export * from './walls.js';
export * from './openings.js';
export * from './underlay.js';
export * from './floors.js';
export * from './roof.js';
export * from './roofOpenings.js';
export { polygonArea, pointInPolygon } from './geom.js';
