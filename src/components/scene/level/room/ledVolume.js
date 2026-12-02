import { Data3DTexture, HalfFloatType, LinearFilter, Matrix4, RGBAFormat, Vector3 } from 'three';

/*
* The LED strips' light on the FURNITURE in XR: a probe grid baked with the room's light map (bakeLed.js
* bakeLedProbes, composited by ledCompositeWorker.js into ledVolumeTexture, filled by ledLight.js). Furniture has
* no lightmap space (its uv are its textures'), so its WebGL materials get a shader patch (withLedVolume, applied
* by LedVolumeMaterials.jsx in XR only) that reads the grid at the fragment's board position, half a cell out
* along its normal (a surface against a wall does not read the probes inside the wall), and blends the ambient
* cube with the squared normal. Added to the indirect diffuse light, like the room's light map.
* One texture and one uniform set for the session, shared by every patched material.
*/
export const ledVolumeTexture = new Data3DTexture(new Uint16Array(4), 1, 1, 1);
ledVolumeTexture.format = RGBAFormat;
ledVolumeTexture.type = HalfFloatType;
ledVolumeTexture.minFilter = ledVolumeTexture.magFilter = LinearFilter;
ledVolumeTexture.needsUpdate = true;

const uniforms = {
    ledVolume: { value: ledVolumeTexture },
    ledVolumeMin: { value: new Vector3() },
    ledVolumeCell: { value: 1 },
    ledVolumeDims: { value: new Vector3(1, 1, 1) },
    ledVolumeOn: { value: 0 },
    ledBoardFromWorld: { value: new Matrix4() }
};
export const ledBoardFromWorld = uniforms.ledBoardFromWorld.value;

// a composite's volume (ledCompositeWorker.js): grid = bakeLed.js ledProbeGrid, data = RGBA half, nx x ny x 6 nz
export function setLedVolume(grid, data) {
    const [nx, ny, nz] = grid.dims;
    if (ledVolumeTexture.image.width !== nx || ledVolumeTexture.image.height !== ny || ledVolumeTexture.image.depth !== nz * 6) ledVolumeTexture.dispose();
    ledVolumeTexture.image = { data, width: nx, height: ny, depth: nz * 6 };
    ledVolumeTexture.needsUpdate = true;
    uniforms.ledVolumeMin.value.fromArray(grid.min);
    uniforms.ledVolumeCell.value = grid.cell;
    uniforms.ledVolumeDims.value.fromArray(grid.dims);
}

// shown or not (Room.jsx: in XR, with a volume of the current plan)
export function setLedVolumeOn(on) {
    uniforms.ledVolumeOn.value = on ? 1 : 0;
}

const VERTEX = /* glsl */`
uniform mat4 ledBoardFromWorld;
varying vec3 vLedPos;
varying vec3 vLedNormal;
`;
const FRAGMENT = /* glsl */`
uniform highp sampler3D ledVolume;
uniform vec3 ledVolumeMin;
uniform float ledVolumeCell;
uniform vec3 ledVolumeDims;
uniform float ledVolumeOn;
varying vec3 vLedPos;
varying vec3 vLedNormal;
vec3 ledVolumeFace(vec3 g, float face) {
    vec3 c = clamp(g, vec3(0.5), ledVolumeDims - 0.5); // inside the face's slab: never filters into the next one
    c.z += face * ledVolumeDims.z;
    return texture(ledVolume, c / vec3(ledVolumeDims.xy, ledVolumeDims.z * 6.0)).rgb;
}
vec3 ledVolumeIrradiance(vec3 p, vec3 n) {
    vec3 g = (p + n * 0.5 * ledVolumeCell - ledVolumeMin) / ledVolumeCell + 0.5;
    vec3 w = n * n;
    return w.x * ledVolumeFace(g, n.x > 0.0 ? 0.0 : 1.0)
        + w.y * ledVolumeFace(g, n.y > 0.0 ? 2.0 : 3.0)
        + w.z * ledVolumeFace(g, n.z > 0.0 ? 4.0 : 5.0);
}
`;

const patched = new Map(); // material -> its own { onBeforeCompile, customProgramCacheKey }

export function withLedVolume(material) {
    if (patched.has(material)) return;
    const own = { onBeforeCompile: material.onBeforeCompile, customProgramCacheKey: material.customProgramCacheKey };
    patched.set(material, own);
    material.onBeforeCompile = (shader, renderer) => {
        own.onBeforeCompile.call(material, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = VERTEX + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
            vLedPos = (ledBoardFromWorld * modelMatrix * vec4(transformed, 1.0)).xyz;
            vLedNormal = mat3(ledBoardFromWorld) * mat3(modelMatrix) * objectNormal;`);
        shader.fragmentShader = FRAGMENT + shader.fragmentShader.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
            #if defined( RE_IndirectDiffuse )
                if (ledVolumeOn > 0.5) irradiance += ledVolumeIrradiance(vLedPos, normalize(vLedNormal));
            #endif`);
    };
    material.customProgramCacheKey = () => `${own.customProgramCacheKey.call(material)}|ledVolume`;
    material.needsUpdate = true;
}

// back to the plain materials (leaving XR: the screen renderer, WebGPU, must not see the patch)
export function withoutLedVolume() {
    for (const [material, own] of patched) {
        Object.assign(material, own);
        material.needsUpdate = true;
    }
    patched.clear();
}
