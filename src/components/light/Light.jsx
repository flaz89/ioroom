import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Object3D, Vector3 } from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import { useStore } from '../../store/appStore';
import { renderSetting } from '../../store/slices/settingSlice';
import { sunLighting } from '../scene/sun/sunLighting';
import SunArc from '../scene/sun/SunArc';
import LightProbes from './LightProbes';
import { activeLevel, levelBounds } from '../../plan/planModel';

// Sizes from the plan (planModel.levelBounds: center + radius of the walls' footprint), room meters
const SUN_MARGIN = 10;      // sun distance = plan radius + this (6 x 6 room: ~14.5 m)
const SHADOW_MARGIN = 1.5;  // shadow camera half side = plan radius + this (walls cast shadows outside)
// ponytail: one 2048 shadow map: past this half side the shadows would get too blurry, so they are cut;
// big buildings need cascaded shadows (graphics quality presets)
const MAX_SHADOW_HALF = 15;
const SHADOW_NEAR = 0.5;   // room meters
const NORMAL_BIAS = 0.02;  // room meters: removes shadow acne on the walls/floor
// With a GI technique on (light probes or SSGI), the environment mostly gives the reflections: the GI does
// the fill light (the environment's diffuse would light every room evenly again). Calibration knob.
const ENVIRONMENT_WITH_GI = 0.25;
// XR (WebGL, no GI): the shared look (exposure, environment light) is tuned on the desktop WITH the SSGI, which
// darkens corners and contacts. Without it the full environment lit every face evenly from every side: on the
// Quest the image was burnt and flat, the sun's shadows filled away. Calibration knobs (tune on the headset).
// environment light multiplier in XR: mostly the reflections. 0.15 with the studio's bright panels; with the
// sky gradient (SceneEnvironment.jsx, no panels to streak the floor) 0.15 left black marble pitch black seen
// head-on (it lives on reflections: ~4% of the environment) and the whole room a touch dark (30/10 on the Quest)
const XR_ENVIRONMENT = 0.35;
const XR_EXPOSURE = 0.85;   // exposure multiplier in XR
// XR DIRECTIONAL FILL (no GI): the environment lights every face alike, so in VR the shapes melted into each
// other. A hemisphere light takes over most of the fill: bright from above (floor), warm and dark from below
// (the floor's bounce: ceilings and beam undersides darker), walls in between. Costs nothing per pixel.
// Strength x PI: three's Lambert divides the irradiance by PI. Calibration knobs (tune on the headset).
// (29/10 on the Quest 2: 0.3 + ground #4d463f turned the white plaster walls grey; then #6e655b with the baked AO
// made the roof pitches a dull brown-grey; then #86827c: ceilings still far darker than walls of the same white
// plaster. Ceilings face down and get mostly this color, walls the average: close to the sky now, as in a white
// room where the ceiling is lit by the floor's and walls' bounce)
const XR_FILL = 0.35;
const XR_SKY = '#f2f5ff';
const XR_GROUND = '#b8b4ae';

const _scale = new Vector3();

/*
* Fingerprint of everything that shapes the shadow map: every visible shadow caster (the sun included) with its
* world matrix, object and geometry. Changes when something moves (drag, door, tabletop, sun), appears, hides
* or is rebuilt (plan edit). One traversal of the visible scene per frame.
* ponytail: a float sum, a collision would only skip one shadow redraw until the next change.
*/
function shadowKey(root) {
    let key = 0;
    let n = 0;
    root.traverseVisible((object) => {
        if (!object.castShadow) return;
        n++;
        const e = object.matrixWorld.elements;
        for (let i = 0; i < 16; i++) key += e[i] * (i + 1) * n;
        key += (object.id + (object.geometry?.id ?? 0) * 0.37) * n;
    });
    return key + n * 1e9;
}

/*
* Scene lights: the sun, the only directional light (it casts the shadows), plus the environment map's
* fill light (SceneEnvironment.jsx; no ambient light: the environment replaces it), dimmed here at night.
* The sun follows the real solar arc of the environment's location, day and clock time (store `sun`,
* edited in the sun panel; values from sun/sunLighting.js); it fades out and turns warm near the horizon,
* and the environment light dims at night. SunArc shows the sun's path while the day/time sliders move.
*
* Centered on the floor plan and sized from it (levelBounds): the target is the plan's center, the sun
* stays outside the building, the shadow camera covers the plan (capped: MAX_SHADOW_HALF), and the
* sun arc goes around it; all follow the plan as it is edited.
* Lives INSIDE the Board (level/Level.jsx): position, arc and shadows are in room units, so in tabletop
* mode they shrink, move and turn with the model. The shadow camera is sized in world units by three.js,
* so its frustum (and normal bias) is rescaled here whenever the board scale changes (two-hand zoom):
* the shadow map always covers just the room, as sharp in the miniature as at 1:1.
*/
export default function Light() {
    const sun = useStore((state) => state.sun);
    const lighting = useMemo(() => sunLighting(sun), [sun]);
    const lightRef = useRef();
    // fill light follows the sun (scene-wide: the environment is set on the scene, not on the board)
    const scene = useThree((state) => state.scene);
    // light probes: WebGPU only for now (the WebGL / XR version comes later)
    const isWebGPU = useThree((state) => state.gl.isWebGPURenderer === true);
    const hasProbes = useStore((state) => state.settings.lightProbes) && isWebGPU;
    const hasSsgi = useStore((state) => renderSetting(state, 'ssgi')) && isWebGPU; // PostEffects.jsx (Scene.jsx)
    // look of the environment (store look, shared): environment multiplier and exposure, chosen by the owner
    const look = useStore((state) => state.look);
    const gl = useThree((state) => state.gl);
    const isXR = useXR((state) => state.mode != null);
    useLayoutEffect(() => {
        const gi = isXR ? XR_ENVIRONMENT : hasProbes || hasSsgi ? ENVIRONMENT_WITH_GI : 1;
        scene.environmentIntensity = lighting.environment * look.environment * gi;
    }, [scene, lighting, hasProbes, hasSsgi, isXR, look.environment]);
    // tone mapping exposure: read by the renderer's output transform (also in XR; and by the WebGPU post-processing's)
    useLayoutEffect(() => { gl.toneMappingExposure = look.exposure * (isXR ? XR_EXPOSURE : 1); }, [gl, isXR, look.exposure]);
    // STILL SHADOWS in XR: the shadow map is redrawn only in the frames where a caster or the sun moved
    // (scene.onBeforeRender runs after the matrix update and before the shadow pass)
    const getThree = useThree((state) => state.get);
    useLayoutEffect(() => {
        if (!isXR) return;
        const { gl: renderer, scene: root } = getThree();
        const shadowMap = renderer.shadowMap;
        const onBeforeRender = root.onBeforeRender;
        let lastKey = NaN;
        shadowMap.autoUpdate = false;
        root.onBeforeRender = function (...args) {
            const key = shadowKey(root);
            if (key !== lastKey) {
                lastKey = key;
                shadowMap.needsUpdate = true;
            }
            onBeforeRender.apply(this, args);
        };
        return () => {
            root.onBeforeRender = onBeforeRender;
            shadowMap.autoUpdate = true;
        };
    }, [isXR, getThree]);
    const appliedScale = useRef(''); // scale | shadow size | sun distance last applied to the shadow camera
    // Plan size: center [x, z] and radius (m) of the level being worked on
    const level = useStore((state) => activeLevel(state.plan));
    const { min, max, center, radius } = useMemo(() => levelBounds(level), [level]);
    const wallHeight = level.wallHeight;
    const sunDistance = radius + SUN_MARGIN;
    const shadowHalf = Math.min(radius + SHADOW_MARGIN, MAX_SHADOW_HALF);

    // Target at the plan's center, inside the board so it follows it (a light's target must be in the scene)
    const [target] = useState(() => new Object3D());
    useLayoutEffect(() => { target.position.set(center[0], 0, center[1]); }, [target, center]);

    useFrame(() => {
        const light = lightRef.current;
        const scale = light.parent.getWorldScale(_scale).x; // board scale (uniform)
        const key = `${scale}|${shadowHalf}|${sunDistance}`; // re-applied on zoom or plan size change
        if (key === appliedScale.current) return;
        appliedScale.current = key;
        const camera = light.shadow.camera;
        camera.left = camera.bottom = -shadowHalf * scale;
        camera.right = camera.top = shadowHalf * scale;
        camera.near = SHADOW_NEAR * scale;
        camera.far = 2 * sunDistance * scale; // the building is around the target, half way
        camera.updateProjectionMatrix();
        light.shadow.normalBias = NORMAL_BIAS * scale;
    });

    return(
        <>
            <primitive object={target} />
            <directionalLight
                ref={lightRef}
                castShadow
                target={target}
                position={[center[0] + lighting.direction[0] * sunDistance, lighting.direction[1] * sunDistance, center[1] + lighting.direction[2] * sunDistance]}
                intensity={lighting.intensity}
                color={lighting.color}
                shadow-mapSize={[2048, 2048]}
            />

            {isXR && <hemisphereLight args={[XR_SKY, XR_GROUND]} intensity={Math.PI * XR_FILL * lighting.environment * look.environment} />}

            <SunArc sun={sun} lighting={lighting} center={center} radius={radius} />

            {hasProbes && <LightProbes min={min} max={max} wallHeight={wallHeight} skyIntensity={lighting.environment} />}
        </>
    );
}
