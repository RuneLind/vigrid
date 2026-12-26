/**
 * A graphics card that draws nothing, but takes what a real one is sent. So three.js and the game run on it as they do in
 * a browser. `shaders`: the finished ones, as they are sent. `most`: what it answers when it is asked how much it can do.
 */
export function card(most = 4096): { canvas: HTMLCanvasElement; shaders: string[] } {
  const shaders: string[] = [], known: Record<string, unknown> = {
    getContextAttributes: () => ({}), isContextLost: () => false, getError: () => 0, getProgramInfoLog: () => "", getShaderInfoLog: () => "",
    getExtension: (name: string) => (/^(EXT_color_buffer_float|OES_texture_float_linear)$/.test(name) ? {} : null),
    getParameter: (of: unknown) => (of === known.VERSION ? "WebGL 2.0" : of === known.VIEWPORT || of === known.SCISSOR_BOX ? [0, 0, 1, 1] : most),
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    // no program wants any numbers or pictures, so none are sent
    getProgramParameter: (_: unknown, of: unknown) => (of === known.ACTIVE_UNIFORMS || of === known.ACTIVE_ATTRIBUTES ? 0 : true),
    shaderSource: (_: unknown, code: string) => { shaders.push(code); },
  };
  let n = 1;
  const gl = new Proxy(known, { get: (o, k: string) => (o[k] ??= /^[A-Z][A-Z0-9_]*$/.test(k) ? n++ : () => ({})) });
  return { canvas: { width: 1200, height: 800, clientWidth: 1200, clientHeight: 800, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => gl } as unknown as HTMLCanvasElement, shaders };
}
