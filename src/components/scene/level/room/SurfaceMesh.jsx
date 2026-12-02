import { Suspense } from 'react';
import { MeshStandardMaterial, RepeatWrapping, SRGBColorSpace } from 'three';
import { useTexture } from '@react-three/drei';
import { TEXTURE_MAPS, useMaterial } from '../../../../materials/library';
import { ROOM_AO_INTENSITY, roomAoTexture } from './roomAo';
import { ledLightTexture } from './ledLight';

const DROP_TINT = '#ff9a1a';    // selection orange: the face a dragged material would land on
const DROP_TINT_STRENGTH = 0.18;
const ANISOTROPY = 8;           // floors and walls are mostly seen at grazing angles

/*
* One batch of room faces sharing a material (Room.jsx merges them into one geometry: one draw call):
* the material `materialId` (or the plain `color`), with an orange tint when `tinted` (a material
* dragged from the materials panel is previewed there). While a texture set loads, the plain material
* shows. Other props (geometry, userData, shadows) go to the mesh.
*
* EFFICIENCY: the room geometry has world-space UVs in meters (roomGeometry.js), so every face uses the
* same texture repeat (1 / tileSize). One shared MeshStandardMaterial per material (and per tint) serves
* every batch that uses it: textures are loaded once (drei cache) and never cloned, shaders and uniforms
* are shared. The shared material is set through the mesh `material` prop (not as a JSX child), so React
* never owns, detaches or disposes it. Built-in MeshStandardMaterial only: WebGPU and WebGL (XR).
* `ao`: the room's baked AO (roomAo.js) as aoMap, read through uv1: only for room batches whose geometry has uv1
* (Room.jsx, once a bake matches the plan). It replaces the material's own ORM AO (tile detail, negligible).
* `led`: the LED strips' baked light (ledLight.js) as lightMap, uv1 too; XR only.
*/
export default function SurfaceMesh({ materialId, tinted, color, ao = false, led = false, ...meshProps }) {
    const material = useMaterial(materialId);
    // a system finish (paint, fixed: library.js) is plain too, with its own color, roughness and metalness
    const baked = ao || led ? `${ao}|${led}` : false; // variant: room AO and / or LED light
    const plain = <mesh {...meshProps} material={material.finish ? finishMaterial(material, tinted, baked) : plainMaterial(color, tinted, baked)} />;
    if (material.maps == null) return plain;
    return (
        <Suspense fallback={plain}>
            <TexturedMesh material={material} tinted={tinted} ao={baked} meshProps={meshProps} />
        </Suspense>
    );
}

function TexturedMesh({ material, tinted, ao, meshProps }) {
    const names = TEXTURE_MAPS.filter((name) => material.maps[name]);
    const loaded = useTexture(names.map((name) => material.maps[name]));
    const textures = Object.fromEntries(names.map((name, index) => [name, loaded[index]]));
    return <mesh {...meshProps} material={texturedMaterial(material, textures, tinted, ao)} />;
}

// SHARED MATERIALS ------------------------------------------------------------------------------
// ponytail: kept for the whole session (a few materials); evict / dispose when the library comes from
// the DB and grows large.
const materials = new Map(); // cache key -> MeshStandardMaterial

const HOVER_TINT_STRENGTH = 0.08; // builder: wall under the mouse (tinted === 'hover'), lighter than a selection
const tint = (tinted) => (tinted ? { emissive: DROP_TINT, emissiveIntensity: tinted === 'hover' ? HOVER_TINT_STRENGTH : DROP_TINT_STRENGTH } : {});

// the baked variant's extra settings ('<ao>|<led>'; roomAo.js, ledLight.js: shared textures, so one variant per material)
const bakedAo = (baked) => ({
    ...(baked && baked.startsWith('true') ? { aoMap: roomAoTexture, aoMapIntensity: ROOM_AO_INTENSITY } : {}),
    ...(baked && baked.endsWith('true') ? { lightMap: ledLightTexture } : {})
});

function plainMaterial(color, tinted, ao) {
    const key = `plain|${color}|${tinted}|${ao}`;
    if (!materials.has(key)) materials.set(key, new MeshStandardMaterial({ color, ...tint(tinted), ...bakedAo(ao) }));
    return materials.get(key);
}

function finishMaterial({ id, finish }, tinted, ao) {
    const key = `${id}|${tinted}|${ao}`;
    if (!materials.has(key)) materials.set(key, new MeshStandardMaterial({ ...finish, ...tint(tinted), ...bakedAo(ao) }));
    return materials.get(key);
}

// textures: { color, normal?, orm?, roughness? } (loaded, drei cache)
function texturedMaterial(material, textures, tinted, ao) {
    // tileSize and map URLs in the key: an owner edit of the real size or of the maps builds a new material
    const key = `${material.id}|${material.tileSize}|${Object.values(material.maps).join(',')}|${tinted}|${ao}`;
    if (!materials.has(key)) {
        // drei's cached textures, configured in place: every user of this set wants the same tiling
        for (const texture of Object.values(textures)) {
            texture.wrapS = texture.wrapT = RepeatWrapping;
            texture.repeat.set(1 / material.tileSize, 1 / material.tileSize); // UVs are meters
            texture.anisotropy = ANISOTROPY;
            texture.needsUpdate = true;
        }
        textures.color.colorSpace = SRGBColorSpace; // color map; normal/roughness stay linear data
        const orm = textures.orm ?? null;
        materials.set(key, new MeshStandardMaterial({
            map: textures.color,
            normalMap: textures.normal ?? null,
            // one ORM texture feeds three slots (one GPU texture): AO darkens crevices under indirect light
            aoMap: orm,
            roughnessMap: orm ?? textures.roughness ?? null,
            metalnessMap: orm,
            metalness: orm ? 1 : 0, // with a metalness map, the map (B channel) decides
            ...tint(tinted),
            ...bakedAo(ao) // the room's AO instead of the ORM's
        }));
    }
    return materials.get(key);
}
