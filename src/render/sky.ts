import * as THREE from "three";

/** The way to the sun: low in the north-west, so that everything throws a long shadow towards the player. */
export const SUN = new THREE.Vector3(-0.62, 0.56, -0.44).normalize();
const vec = (v: THREE.Vector3) => `vec3(${v.toArray().map((n) => n.toFixed(4)).join(", ")})`;

/** Light of the sky in a direction, without the sun itself. Metal and water mirror the same one. */
export const SKY = /* glsl */ `
const vec3 SUN = ${vec(SUN)};
vec3 skyLight(vec3 d){
  float up = d.y, sun = max(0., dot(d, SUN));
  vec3 c = mix(vec3(.80, .74, .64), vec3(.16, .30, .55), smoothstep(-.02, .62, up));
  return c + vec3(1., .62, .30)*pow(sun, 6.)*.45;
}`;

/** The sky as one sees it who looks up, which is darker than what `skyLight` gives to be mirrored: pale and warm under the sun, blue on the other side. Distant land takes its colour at the horizon. */
export const HEAVEN = /* glsl */ `
vec3 heaven(vec3 d){
  float up = max(d.y, 0.), side = max(0., dot(normalize(vec3(d.x, .0001, d.z)), normalize(vec3(SUN.x, 0., SUN.z)))*.5 + .5);
  vec3 low = mix(vec3(.250, .345, .480), vec3(.700, .530, .345), pow(side, 6.)*.9), c = mix(low, vec3(.060, .145, .345), pow(smoothstep(-.02, .80, up), .60));
  return c + vec3(1., .62, .30)*pow(max(0., dot(d, SUN)), 10.)*.28;
}`;
