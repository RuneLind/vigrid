import * as THREE from "three";
import type { Size } from "../sim/defs.ts";
import { HEAVEN, SKY } from "./sky.ts";
import { LAND } from "./soil.ts";
import { FOG, shared } from "./terrain.ts";

/** The water of a lake at a place, as deep as this. Alpha: how little one sees through it. */
export const LAKE = (size: Size) => /* glsl */ `uniform sampler2D uRipple; uniform samplerCube uAround; uniform float uFree; ${SKY}${HEAVEN}${FOG(size)}
  vec4 lake(vec3 at, float deep){
    vec2 p = at.xz; float t = uTime, px = length(fwidth(p)); const mat2 R = mat2(.80,.60,-.60,.80);
    // three sizes of waves, each on its way somewhere else
    vec4 w1 = texture2D(uRipple, p/83. + t*vec2(.012,.008)), w2 = texture2D(uRipple, R*p/37. + t*vec2(-.022,.014)), w3 = texture2D(uRipple, R*R*p/15. + t*vec2(.035,-.042));
    float gust = texture2D(uRipple, R*p/410. + t*vec2(.004,.003)).r, far = smoothstep(.09, .42, px); // smooth here and rough there, and from afar they even out
    vec2 tilt = ((w1.gb - .5)*.9 + (w2.gb - .5)*R*.8 + (w3.gb - .5)*(R*R)*.6)*mix(.35, 1., smoothstep(0., 5., deep))*(.45 + gust*1.1)*(1. - .78*far);
    vec3 v = normalize(cameraPosition - at), n = normalize(vec3(-tilt.x*.5, 1., -tilt.y*.5));
    float low = 1. - max(0., dot(n, v)), mirror = .05 + .75*low*low*low;
    vec3 body = mix(vec3(.060,.150,.140), vec3(.010,.042,.058), 1. - exp(-deep*.30))*(.8 + .55*w1.r);
    vec3 seen = reflect(-v, n), sky = skyLight(seen);
    if (uFree > 0.) { // from a low angle one knows what is in the mirror
      seen.y = abs(seen.y); vec3 flat_ = normalize(mix(seen, reflect(-v, vec3(0., 1., 0.)), .55)); vec3 hills = textureCube(uAround, flat_, 1.5 + far*2.).rgb;
      sky = mix(sky, mix(hills, heaven(vec3(seen.x, .02, seen.z)), .30*(1. - smoothstep(.0, .5, flat_.y))), uFree); mirror = mix(mirror, .03 + .85*low*low*low*low, uFree);
    }
    vec3 c = mix(body, sky, mirror);
    // the sun breaks into sparks on the steepest of the waves
    // however far away they are, the smallest of them are a few pixels long
    vec4 w4 = texture2D(uRipple, R*p/exp2(floor(log2(max(1e-4, px)*70.))) + t*vec2(.09,-.07)); vec2 spark = tilt*1.5 + (w4.gb - .5)*.55*mix(.35, 1., far);
    vec3 s = normalize(vec3(-spark.x, 1., -spark.y)), s0 = normalize(vec3(-tilt.x*1.2, 1., -tilt.y*1.2)), half0 = normalize(v + SUN); float hit = max(0., dot(s, half0));
    vec3 glint = vec3(1., .86, .66)*(pow(hit, 420.)*4.2*(.5 + gust)*(1. - .55*far) + pow(max(0., dot(s0, half0)), 26.)*.05)*(1. - uStrat)*mix(1., texture2D(uFog, p/${size.world.toFixed(1)}).r, uFogOn);
    c = mix(c, mix(vec3(.040,.100,.112), vec3(.014,.046,.068), smoothstep(0., 16., deep))*(.85 + .3*w1.r), uStrat*.85);
    // the shore: clear shallows, and foam that comes and goes
    float wave = sin(deep*1.7 - t*1.1 + texture2D(uRipple, p/160.).r*14.), lace = texture2D(uRipple, p/9. - t*.02).r*.5 + w2.r*.5;
    float foam = smoothstep(.34, .85, lace*.45 + (1. - smoothstep(.0, 2.6, deep))*(.36 + .20*wave))*(1. - smoothstep(1., 3.2, deep))*(1. - smoothstep(1.5, 5., px));
    c = mix(c, vec3(.62,.68,.68), foam*.75*(1.-uStrat)*mix(1., .45, smoothstep(.1, .5, px)));
    return vec4(warFog(c, p) + glint, mix(mix(.30, 1., 1. - exp(-deep*.55)), .86, uStrat) + foam*.2);
  }`;

/** The lakes: one sheet over the whole land, which shows where that lies lower. */
export function water(size: Size): THREE.Mesh {
  const { world } = size;
  const g = new THREE.PlaneGeometry(world, world).rotateX(-Math.PI / 2).translate(world / 2, -0.6, world / 2);
  const m = new THREE.ShaderMaterial({
    uniforms: shared, transparent: true, // it hides the bed also from what asks how far away things are
    vertexShader: "varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.); }",
    fragmentShader: /* glsl */ `varying vec3 vW; ${LAND(size)}${LAKE(size)} void main(){ gl_FragColor = lake(vW, max(0., -.6 - texture2D(uHeight, heightUv(vW.xz)).r)); }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 1;
  return mesh;
}
