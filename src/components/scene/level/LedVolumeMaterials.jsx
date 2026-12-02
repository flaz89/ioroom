import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { objectMeshes } from './objectMeshes';
import { ledBoardFromWorld, withLedVolume, withoutLedVolume } from './room/ledVolume';

/*
* XR only (Level.jsx), inside the Board: the furniture's materials read the LED strips' probe grid (room/ledVolume.js).
* Every frame: the board -> world matrix for the shader (tabletop moves and scales the board), and every standard
* material of the objects (objectMeshes.js: pieces, their moving parts, hover copies) gets the patch before it is
* first drawn (a material already patched is skipped). WebGL only (XR always is). Unmounted = patches removed.
*/
export default function LedVolumeMaterials() {
    const ref = useRef();
    const isWebGL = useThree((state) => state.gl.isWebGPURenderer !== true);
    useEffect(() => withoutLedVolume, []);
    useFrame(() => {
        if (!isWebGL || ref.current == null) return;
        ledBoardFromWorld.copy(ref.current.matrixWorld).invert();
        for (const mesh of objectMeshes.values()) {
            mesh.traverse((object) => {
                const materials = Array.isArray(object.material) ? object.material : [object.material];
                for (const material of materials) if (material?.isMeshStandardMaterial) withLedVolume(material);
            });
        }
    });
    return <group ref={ref} />;
}
