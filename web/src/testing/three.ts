// Three.js for end-to-end tests: page code imports this module from the Vite dev server
// (`await import('/src/testing/three.ts')`) to get the same Three.js instance the app uses, for
// example to build a THREE.Plane for Viewport.setClipping. See web/e2e/support/helpers.ts.

export * as THREE from 'three';
