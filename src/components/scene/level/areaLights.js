import { RectAreaLightNode } from 'three/webgpu';
import { RectAreaLightTexturesLib } from 'three/examples/jsm/lights/RectAreaLightTexturesLib.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

// RectAreaLight needs its LTC lookup tables, once per renderer kind: WebGPU on screen, WebGL in XR / fallback.
// Imported for its side effect by whoever mounts a rectAreaLight (SingleObject.jsx: LED strips).
RectAreaLightUniformsLib.init();
RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());
