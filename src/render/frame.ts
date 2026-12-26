import * as THREE from "three";
import type { Look } from "./detail.ts";
import { HEAVEN, SKY } from "./sky.ts";

const VERT = "varying vec2 vUv; void main(){ vUv = position.xy*.5 + .5; gl_Position = vec4(position.xy, 0., 1.); }";
/** A step that works out a whole picture, dot by dot. */
export const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string, more: THREE.ShaderMaterialParameters = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...more });
const all = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)));
const alone = new THREE.Scene().add(all), flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
all.frustumCulled = false;
/** Runs a step. `to` is the picture it fills, or null for the screen. layer: which one, if it is a stack of them */
export function fill(gl: THREE.WebGLRenderer, step: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null, layer = 0): void { all.material = step; gl.setRenderTarget(to, layer); gl.render(alone, flat); }

/** Light of any strength in no more room than ordinary colours. It has no alpha. */
const BRIGHT = { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type } as const;

/** How many times the glow is halved in size. Each step reaches twice as far. */
const STEPS = 5;
/** Corners are not darkened on the strategic map, where nothing has a shape. */
const SHADE_TO = 1000;

/** From above one looks through too little air to see it. */
const NO_HAZE = new THREE.Vector4(0, 0, 0, 1);

/** Fits light of any strength in `gl_FragColor` to what a screen can show. */
export const FIT = /* glsl */ `
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      vec3 s = gl_FragColor.rgb; float g = dot(s, vec3(.3, .55, .15));
      s = mix(vec3(g), s, 1.08); s = mix(s, s*s*(3. - 2.*s), .12);
      s += (fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5)/255.; // or dark slopes show steps
      gl_FragColor.rgb = s;`;

/** What the fire and smoke need to know about the world behind them. */
export const behind = {
  /** how far away the ground or a unit is, one dot for each CSS pixel */
  uZ: { value: null as THREE.Texture | null },
  /** the world without fire and smoke */
  uWorld: { value: null as THREE.Texture | null },
  /** size of `uZ` in dots, and how far the camera sees to the side and up at distance 1 */
  uView: { value: new THREE.Vector2(1, 1) },
  uTan: { value: new THREE.Vector2(1, 1) },
  /** size of the screen in its own pixels */
  uScreen: { value: new THREE.Vector2(1, 1) },
};

/**
 * Puts the picture together. The world is drawn with its light as strong as it is, also where that is
 * more than a screen can show. Then corners are darkened, fire and smoke go on top, what is very bright
 * glows, and all of it is fitted to the screen. The signs for the player come last and keep their colours.
 *
 * Shade, fire and smoke are soft, so one dot for each CSS pixel is enough for them. On a Retina screen that
 * is a quarter of the dots, and it is what pays for the rest.
 */
export class Frame {
  private world: THREE.WebGLRenderTarget;
  private z = this.soft(THREE.RedFormat, THREE.FloatType, THREE.NearestFilter);
  private shade = this.soft(THREE.RedFormat, THREE.UnsignedByteType);
  private shade2 = this.soft(THREE.RedFormat, THREE.UnsignedByteType);
  private air = this.soft(THREE.RGBAFormat, THREE.HalfFloatType);
  private glow = Array.from({ length: STEPS }, () => this.soft(BRIGHT.format, BRIGHT.type));
  private range = { value: new THREE.Vector2() };
  private strat = { value: 0 };
  /** where the camera is, and how it is turned */
  private eye = { value: new THREE.Vector3() };
  private turn = { value: new THREE.Matrix3() };
  /** size in CSS pixels */
  private w = 4;
  private h = 4;
  private now: Look = { dots: 1, plain: false };
  /** For a film, which lays several pictures over each other before it fits them to the screen: where this one goes, with its light as strong as it is and without the signs. */
  raw: THREE.WebGLRenderTarget | null = null;
  /** size of the world's picture in dots */
  private dots = { value: new THREE.Vector2(1, 1) };

  private toZ = pass({ tDepth: { value: null }, uRange: this.range, uView: behind.uView, uDots: this.dots }, /* glsl */ `uniform sampler2D tDepth; uniform vec2 uRange, uView, uDots;
    float get(ivec2 p){ return texelFetch(tDepth, min(p, ivec2(uDots) - 1), 0).r; }
    void main(){
      // the middle of a CSS pixel can lie between the dots of the world. Depth changes evenly along a flat surface, so in between is right there; across an edge the nearer side counts.
      // Where it lies right on a dot, the ones beside it have no say: what is near would get a rim without smoke
      vec2 p = gl_FragCoord.xy*uDots/uView - .5, f = fract(p); ivec2 i = ivec2(p), o = ivec2(step(vec2(.01), f));
      vec4 d = vec4(get(i), get(i + ivec2(o.x, 0)), get(i + ivec2(0, o.y)), get(i + o)), z = uRange.x*uRange.y/(uRange.y - (uRange.y - uRange.x)*d);
      float near = min(min(z.x, z.y), min(z.z, z.w)), far = max(max(z.x, z.y), max(z.z, z.w)), mid = mix(mix(d.x, d.y, f.x), mix(d.z, d.w, f.x), f.y);
      gl_FragColor = vec4(far - near < near*.004 ? uRange.x*uRange.y/(uRange.y - (uRange.y - uRange.x)*mid) : near); }`);

  /** Corners and the foot of things get less light from the sky. Looks around each dot for what stands higher than its surface. */
  private toShade = pass({ ...behind, uReach: { value: 8 }, uRange: this.range }, /* glsl */ `uniform sampler2D uZ; uniform vec2 uView, uTan, uRange; uniform float uReach;
    float far(vec2 p){ return texelFetch(uZ, ivec2(clamp(p, vec2(0.), uView - 1.)), 0).r; }
    vec3 at(vec2 p, float z){ return vec3((p/uView*2. - 1.)*uTan*z, -z); }
    void main(){
      vec2 c = gl_FragCoord.xy; float z = far(c); if (z > uRange.y*.98) { gl_FragColor = vec4(1.); return; }
      vec3 p = at(c, z); const vec2 X = vec2(1., 0.), Y = vec2(0., 1.);
      // the way the surface faces, from the neighbour that lies on it too
      float l = far(c - X), r = far(c + X), d = far(c - Y), u = far(c + Y);
      vec3 n = normalize(cross(abs(l - z) < abs(r - z) ? p - at(c - X, l) : at(c + X, r) - p, abs(d - z) < abs(u - z) ? p - at(c - Y, d) : at(c + Y, u) - p));
      float turn = 6.2832*fract(52.9829189*fract(dot(floor(c), vec2(.06711056, .00583715)))), wide = uReach/(z*uTan.y)*uView.y*.5, sum = 0.;
      for (int i = 0; i < 9; i++) {
        float k = (float(i) + .6)/9., a = turn + float(i)*2.39996; vec2 q = c + vec2(cos(a), sin(a))*k*wide;
        vec3 v = at(floor(q) + .5, far(q)) - p; float vv = dot(v, v)/(uReach*uReach), up = dot(v, n)/uReach - .012 - z*.00003, near = max(0., 1. - vv);
        sum += near*near*max(0., up)/(vv + .02);
      }
      gl_FragColor = vec4(max(0., 1. - sum*.30));
    }`);
  /** Evens out the grain of the shade, but not across the edge of a thing. */
  private toSmooth = pass({ ...behind, tFrom: { value: null }, uStep: { value: new THREE.Vector2() } }, /* glsl */ `uniform sampler2D uZ, tFrom; uniform vec2 uView, uStep;
    void main(){ ivec2 c = ivec2(gl_FragCoord.xy), top = ivec2(uView) - 1; float z = texelFetch(uZ, c, 0).r, sum = 0., all = 0.;
      for (int i = -3; i <= 3; i++) { ivec2 q = clamp(c + ivec2(uStep)*i, ivec2(0), top); float w = max(0., 1. - abs(texelFetch(uZ, q, 0).r - z)/(z*.012 + .3))*(4. - abs(float(i))) + .0001; sum += texelFetch(tFrom, q, 0).r*w; all += w; }
      gl_FragColor = vec4(sum/all); }`);

  /** What is bright enough to glow. */
  private toBright = pass({ tFrom: { value: null }, tAir: { value: null }, uDot: { value: new THREE.Vector2() } }, /* glsl */ `varying vec2 vUv; uniform sampler2D tFrom, tAir; uniform vec2 uDot;
    vec3 get(vec2 o){ vec2 p = vUv + o*uDot; vec4 a = texture2D(tAir, p); vec3 c = min(texture2D(tFrom, p).rgb*a.a + a.rgb, vec3(24.)); float l = max(c.r, max(c.g, c.b)); return c*max(0., l - 1.05)/max(l, 1e-4)/(1. + l*.12); }
    void main(){ gl_FragColor = vec4((get(vec2(-.5)) + get(vec2(.5, -.5)) + get(vec2(-.5, .5)) + get(vec2(.5)))*.25, 1.); }`);
  private toHalf = pass({ tFrom: { value: null }, uDot: { value: new THREE.Vector2() } }, /* glsl */ `varying vec2 vUv; uniform sampler2D tFrom; uniform vec2 uDot;
    vec3 get(float x, float y){ return texture2D(tFrom, vUv + vec2(x, y)*uDot).rgb; }
    void main(){ gl_FragColor = vec4(get(0., 0.)*.125 + (get(-2., -2.) + get(2., -2.) + get(-2., 2.) + get(2., 2.))*.03125 + (get(0., -2.) + get(-2., 0.) + get(2., 0.) + get(0., 2.))*.0625 + (get(-1., -1.) + get(1., -1.) + get(-1., 1.) + get(1., 1.))*.125, 1.); }`);
  private toWide = pass({ tFrom: { value: null }, uDot: { value: new THREE.Vector2() }, uShare: { value: 1 } }, /* glsl */ `varying vec2 vUv; uniform sampler2D tFrom; uniform vec2 uDot; uniform float uShare;
    vec3 get(float x, float y){ return texture2D(tFrom, vUv + vec2(x, y)*uDot).rgb; }
    void main(){ gl_FragColor = vec4((get(0., 0.)*4. + (get(-1., 0.) + get(1., 0.) + get(0., -1.) + get(0., 1.))*2. + get(-1., -1.) + get(1., -1.) + get(-1., 1.) + get(1., 1.))/16.*uShare, 1.); }`, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });

  /** The last step writes to the screen. */
  private toScreen = pass({ tWorld: { value: null }, tAir: { value: null }, tShade: { value: null }, tGlow: { value: null }, uStrat: this.strat, uShade: { value: 1 }, tDepth: { value: null }, uRange: this.range, uTan: behind.uTan, uEye: this.eye, uTurn: this.turn, uHaze: { value: new THREE.Vector4() }, uRaw: { value: false } }, /* glsl */ `varying vec2 vUv; uniform sampler2D tWorld, tAir, tShade, tGlow, tDepth; uniform bool uRaw; uniform float uStrat, uShade; uniform vec2 uRange, uTan; uniform vec3 uEye; uniform mat3 uTurn; uniform vec4 uHaze; ${SKY}${HEAVEN}
    void main(){
      vec3 c = texture2D(tWorld, vUv).rgb; vec4 air = texture2D(tAir, vUv);
      float light = dot(c, vec3(.3, .55, .15)), shade = mix(1., texture2D(tShade, vUv).r, uShade*(1. - .55*smoothstep(.25, 1.4, light)));
      c *= mix(vec3(shade), vec3(1.), vec3(.0, .02, .06)*(1. - shade)); // what light is left there comes from the sky
      if (uHaze.x > 0.) {
        float d = texture2D(tDepth, vUv).r;
        if (d < 1.) { // the air shows over long distances: it takes away the blue first, and gives its own colour. Mist lies low
          vec3 ray = uTurn*vec3((vUv*2. - 1.)*uTan, -1.); float far = uRange.x*uRange.y/(uRange.y - (uRange.y - uRange.x)*d)*length(ray); ray = normalize(ray);
          float up = max(uEye.y, 0.)/uHaze.w, drop = ray.y*far/uHaze.w, low = abs(drop) < .001 ? exp(-up) : (exp(-up) - exp(-up - drop))/drop;
          float thick = max(0., far - uHaze.y)*uHaze.x, mist = max(0., far - uHaze.y)*uHaze.z*min(low, 1.);
          vec3 sky = heaven(normalize(vec3(ray.x, .02, ray.z)));
          c = c*exp(-(thick*vec3(.72, .95, 1.25) + mist)) + sky*(1. - exp(-(thick*vec3(.80, .98, 1.20) + mist)));
        }
      }
      c = c*air.a + air.rgb + texture2D(tGlow, vUv).rgb*.11;
      vec2 e = vUv - .5; c *= 1. - dot(e, e)*.34*(1. - uStrat);
      gl_FragColor = vec4(c, 1.);
      if (uRaw) return;
      ${FIT}
    }`);

  constructor() {
    this.world = new THREE.WebGLRenderTarget(4, 4, { ...BRIGHT, samples: 4, depthTexture: new THREE.DepthTexture(4, 4), generateMipmaps: false });
    behind.uZ.value = this.z.texture; behind.uWorld.value = this.world.texture;
  }

  private soft(format: THREE.PixelFormat, type: THREE.TextureDataType, filter: THREE.MagnificationTextureFilter = THREE.LinearFilter): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(4, 4, { format, type, depthBuffer: false, magFilter: filter, minFilter: filter, generateMipmaps: false });
  }

  /** How much detail the world gets. Only its own picture changes: the canvas would lose what is on it, and the signs for the player stay sharp. */
  look(look: Look): void {
    const { dots } = (this.now = look), fine = dots >= 1.5 ? 2 : 4; // where dots are small, half the smoothing cannot be told from all of it
    if (this.world.samples !== fine) { this.world.samples = fine; this.world.dispose(); }
    this.dots.value.set(Math.floor(this.w * dots), Math.floor(this.h * dots));
    this.world.setSize(this.dots.value.x, this.dots.value.y);
  }

  /** @param w,h size in CSS pixels. screen: dots of the screen for each of them. */
  resize(w: number, h: number, screen: number): void {
    this.w = w; this.h = h;
    this.look(this.now);
    for (const t of [this.z, this.shade, this.shade2, this.air]) t.setSize(Math.floor(w), Math.floor(h));
    this.glow.forEach((t, i) => t.setSize(Math.max(1, Math.round(w / 2 ** (i + 1))), Math.max(1, Math.round(h / 2 ** (i + 1)))));
    behind.uView.value.set(Math.floor(w), Math.floor(h)); behind.uScreen.value.set(Math.floor(w * screen), Math.floor(h * screen));
  }

  private run(gl: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null, set: Record<string, unknown> = {}): void {
    for (const k in set) m.uniforms[k]!.value = set[k];
    fill(gl, m, to);
  }

  /**
   * @param world what is lit, with a camera that is `dist` from the ground. strat: 0 on the battlefield, 1 on the strategic map.
   * @param air fire and smoke
   * @param signs what is drawn for the player: routes, rings, icons
   * @param haze how thick the air is for each unit of distance, how far away that begins, how thick the mist is at the height of the lakes, and how high it goes
   */
  draw(gl: THREE.WebGLRenderer, world: THREE.Scene, air: THREE.Scene, signs: THREE.Scene, cam: THREE.PerspectiveCamera, dist: number, strat: number, haze = NO_HAZE): void {
    const up = Math.tan((cam.fov * Math.PI) / 360), auto = gl.autoClear, shaded = !this.now.plain && dist < SHADE_TO;
    this.eye.value.setFromMatrixPosition(cam.matrixWorld); this.turn.value.setFromMatrix4(cam.matrixWorld);
    this.range.value.set(cam.near, cam.far); behind.uTan.value.set(up * cam.aspect, up); this.strat.value = strat;
    gl.info.reset();
    gl.setRenderTarget(this.world);
    gl.render(world, cam);

    gl.autoClear = false;
    this.run(gl, this.toZ, this.z, { tDepth: this.world.depthTexture });
    if (shaded) {
      this.run(gl, this.toShade, this.shade, { uReach: 4 + dist * 0.028 });
      this.run(gl, this.toSmooth, this.shade2, { tFrom: this.shade.texture, uStep: new THREE.Vector2(1, 0) });
      this.run(gl, this.toSmooth, this.shade, { tFrom: this.shade2.texture, uStep: new THREE.Vector2(0, 1) });
    }
    gl.setRenderTarget(this.air);
    gl.setClearColor(0, 1); gl.clear(true, false, false); // alpha: how much of the world still shows
    gl.render(air, cam);

    const g = this.glow, dot = (t: THREE.WebGLRenderTarget) => new THREE.Vector2(1 / t.width, 1 / t.height);
    this.run(gl, this.toBright, g[0]!, { tFrom: this.world.texture, tAir: this.air.texture, uDot: dot(this.air) });
    for (let i = 1; i < STEPS; i++) this.run(gl, this.toHalf, g[i]!, { tFrom: g[i - 1]!.texture, uDot: dot(g[i - 1]!) });
    for (let i = STEPS - 1; i > 0; i--) this.run(gl, this.toWide, g[i - 1]!, { tFrom: g[i]!.texture, uDot: dot(g[i]!) });

    this.run(gl, this.toScreen, this.raw, { uRaw: !!this.raw, tWorld: this.world.texture, tAir: this.air.texture, tShade: this.shade.texture, tGlow: g[0]!.texture, uShade: shaded ? 1 - strat : 0, tDepth: this.world.depthTexture, uHaze: haze });
    if (!this.raw) gl.render(signs, cam);
    gl.autoClear = auto;
  }

  dispose(): void { this.world.depthTexture?.dispose(); for (const t of [this.world, this.z, this.shade, this.shade2, this.air, ...this.glow]) t.dispose(); }
}
