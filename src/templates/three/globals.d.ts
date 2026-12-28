/** The Three.js library. */
declare var THREE: typeof import('three');
/** The scene Zap draws. Add things to it. */
declare var scene: import('three').Scene;
/** A perspective camera at (0, 0, 5), looking at the center. */
declare var camera: import('three').PerspectiveCamera;
/** The renderer, already the right size, with shadows on. */
declare var renderer: import('three').WebGLRenderer;
/** Drag to orbit, scroll to zoom. Turned on the first time you use it. */
declare var controls: import('three/addons/controls/OrbitControls.js').OrbitControls;
/** The canvas that fills the output. */
declare var canvas: HTMLCanvasElement;
/** Canvas width in pixels. */
declare var width: number;
/** Canvas height in pixels. */
declare var height: number;
/** Screen pixels per point: 2 on a Retina display. */
declare var dpr: number;
/** Pointer position in canvas pixels. */
declare var mouse: { x: number; y: number; down: boolean; over: boolean };
/** Keys held right now: `keys.ArrowLeft`, `keys.a`, `keys.Space`. */
declare var keys: Record<string, boolean>;
/** Runs your function every frame, then draws the scene. `t` is seconds since the start, `dt` since the last frame. */
declare function loop(update: (t: number, dt: number, frame: number) => void): void;
/** Fixes the canvas at a low resolution and scales it up with sharp pixels. Call it first. */
declare function size(width: number, height: number): void;
