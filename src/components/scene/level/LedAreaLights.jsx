import { useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import { useStore } from '../../../store/appStore';
import { LED_AREA_INTENSITY, kelvinColor, ledLightArea } from '../../../models/ledStrip';
import { isOn } from '../../../wiring/lines';
import { objectMeshes } from './objectMeshes';
import './areaLights'; // LTC tables of the area lights

/*
* Area lights of the LED STRIPS (models/ledStrip.js), inside the Board: a FIXED POOL of MAX_LED_LIGHTS
* rectAreaLights, mounted while the scene has at least one strip. A light per strip changed the light count
* at every strip added / removed, and that recompiles every material (2-4 s freeze on WebGPU); now only the
* first strip of a scene does. Slot i = the i-th strip (switched-on ones first, then instance order), following its LIVE mesh
* (objectMeshes.js: drags included); a free slot stays at intensity 0. Off = intensity 0 (no recompile).
* XR (WebGL on the Quest): NO lights. Their LTC shading runs for every pixel even at intensity 0 (4 of them took a
* Quest 2 scene to 16 FPS, 02/12; spot lights instead cost ~10 FPS and looked fake): the room shows the strips'
* BAKED light (room/bakeLed.js, ledLight.js: every strip, no MAX_LED_LIGHTS limit there).
* ponytail: strips past MAX_LED_LIGHTS only glow; nearest-to-the-viewer choice if scenes get many strips.
*/
export const MAX_LED_LIGHTS = 8;

const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _euler = new THREE.Euler();

export default function LedAreaLights() {
    // "id length kelvin on" per strip: re-render only when one of them changes
    const key = useStore((state) => state.objects.instances
        .filter((object) => object.type === 'led')
        .map((object) => [object.id, object.length, object.kelvin, isOn(state.lines, state.lightsOn, state.iot, object.id) ? 1 : 0].join(' '))
        .join('|'));
    const isXR = useXR().mode != null;
    const lights = useRef([]);
    // the slots go to the strips that are ON first (a 5th strip switched on while 4 off ones held the slots stayed
    // dark on screen, 02/12), then in instance order
    const strips = key === '' ? [] : key.split('|').map((line) => {
        const [id, length, kelvin, on] = line.split(' ');
        return { id, length: Number(length), kelvin: Number(kelvin) || undefined, on: on === '1' };
    }).sort((a, b) => b.on - a.on).slice(0, MAX_LED_LIGHTS);

    useFrame(() => {
        strips.forEach((strip, i) => {
            const light = lights.current[i];
            const mesh = objectMeshes.get(strip.id);
            if (light == null || mesh == null || light.parent == null) return;
            // strip mesh in board space, then the light's own offset on the diffuser
            _matrix.copy(light.parent.matrixWorld).invert().multiply(mesh.matrixWorld);
            _matrix.decompose(_position, _quaternion, _scale);
            const area = ledLightArea(strip.length);
            light.position.fromArray(area.position).multiply(_scale).applyQuaternion(_quaternion).add(_position);
            light.quaternion.copy(_quaternion).multiply(_turn.setFromEuler(_euler.fromArray(area.rotation)));
        });
    });

    if (strips.length === 0 || isXR) return null;
    return Array.from({ length: MAX_LED_LIGHTS }, (_, i) => {
        const strip = strips[i];
        const area = ledLightArea(strip?.length);
        return (
            <rectAreaLight key={i} ref={(light) => { lights.current[i] = light; }}
                width={area.width} height={area.height} color={kelvinColor(strip?.kelvin)}
                intensity={strip?.on ? LED_AREA_INTENSITY : 0} />
        );
    });
}
