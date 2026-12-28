/**
 * Plays a formula as sound. `t` counts up by one forevery sample.
 * Return a whole number (only the lowest 8 bits are heard), or `[left, right]` for stereo.
 * @param options `rate` is samples per second (8000), `volume` is 0 to 1 (0.3), and `float: true` expects -1 to 1 instead of bytes.
 */
declare function bytebeat(formula: (t: number) => number | [number, number], options?: { rate?: number; volume?: number; float?: boolean }): void;
/** The 1024 samples being heard right now, from -1 to 1. */
declare var wave: Float32Array;
/** How loud it is right now, from 0 to 1. */
declare var level: number;
/** 2D drawing context, for drawing your own picture inside `loop`. */
declare var ctx: CanvasRenderingContext2D;
/** The canvas that fills the output. */
declare var canvas: HTMLCanvasElement;
/** Canvas width in pixels. */
declare var width: number;
/** Canvas height in pixels. */
declare var height: number;
/** Pointer position in canvas pixels. */
declare var mouse: { x: number; y: number; down: boolean; over: boolean };
/** Keys held right now: `keys.ArrowLeft`, `keys.a`, `keys.Space`. */
declare var keys: Record<string, boolean>;
/** Runs your function every frame. Use it to replace the built-in picture. */
declare function loop(draw: (t: number, dt: number, frame: number) => void): void;
/** Fixes the canvas at a low resolution and scales it up with sharp pixels. */
declare function size(width: number, height: number): void;
