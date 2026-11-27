/**
 * Standalone Three.js runtime exposed to /3d-output/project.html views inside
 * the 3D Printing Project Viewer sidecar (`window.THREE`, `window.OrbitControls`,
 * `window.STLLoader`, `window.RoomEnvironment`).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

window.THREE = THREE;
window.OrbitControls = OrbitControls;
window.STLLoader = STLLoader;
window.RoomEnvironment = RoomEnvironment;
