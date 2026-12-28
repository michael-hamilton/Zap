type UniformValue = number | boolean | number[];
/**
 * Runs a fragment shader over the whole canvas, every frame.
 * Built in: `time`, `resolution`, `mouse`, `frame`, `prev`. Write to `fragColor`. Shadertoy's `mainImage` works too.
 * @param glsl The shader code.
 * @param uniforms Your own values. A function is called with the time each frame.
 */
declare function shader(glsl: string, uniforms?: Record<string, UniformValue | ((t: number) => UniformValue)>): void;
/** The canvas that fills the output. */
declare var canvas: HTMLCanvasElement;
/** Canvas width in pixels. */
declare var width: number;
/** Canvas height in pixels. */
declare var height: number;
/** Screen pixels per point: 2 on a Retina display. */
declare var dpr: number;
/** Pointer position in canvas pixels, measured from the top left. */
declare var mouse: { x: number; y: number; down: boolean; over: boolean };
/** Keys held right now: `keys.ArrowLeft`, `keys.a`, `keys.Space`. */
declare var keys: Record<string, boolean>;
/** Runs your function every frame. `t` is seconds since the start. */
declare function loop(draw: (t: number, dt: number, frame: number) => void): void;
/** Fixes the canvas at a low resolution and scales it up. Makes heavy shaders much faster. Call it first. */
declare function size(width: number, height: number): void;
