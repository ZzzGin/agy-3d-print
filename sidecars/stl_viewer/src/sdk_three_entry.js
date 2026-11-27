/**
 * Standalone Three.js runtime exposed to /3d-output/project.html views inside
 * the 3D Printing Project Viewer sidecar (`window.THREE`, `window.OrbitControls`,
 * `window.STLLoader`).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

window.THREE = THREE;
window.OrbitControls = OrbitControls;
window.STLLoader = STLLoader;
