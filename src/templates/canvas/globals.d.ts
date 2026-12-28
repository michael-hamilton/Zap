/** The canvas that fills the output. */
declare var canvas: HTMLCanvasElement;
/** 2D drawing context. Created the first time you use it. */
declare var ctx: CanvasRenderingContext2D;
/** WebGL 2 context. Created the first time you use it. Use either `gl` or `ctx`, not both. */
declare var gl: WebGL2RenderingContext;
/** Canvas width in pixels. */
declare var width: number;
/** Canvas height in pixels. */
declare var height: number;
/** Screen pixels per point: 2 on a Retina display. */
declare var dpr: number;
/** Pointer position in canvas pixels. */
declare var mouse: { x: number; y: number; down: boolean; over: boolean };
/** Keys held right now, by name: `keys.ArrowLeft`, `keys.a`, `keys.Space`. Click the output first. */
declare var keys: Record<string, boolean>;
/**
 * Runs your function every frame.
 * @param draw `t` is seconds since the sketch started, `dt` is seconds since the last frame, `frame` counts up from 0.
 */
declare function loop(draw: (t: number, dt: number, frame: number) => void): void;
/** Fixes the canvas at a low resolution and scales it up with sharp pixels, e.g. `size(320, 200)`. Call it first. */
declare function size(width: number, height: number): void;
