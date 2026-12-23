import * as THREE from "three";
import { GRID } from "./models.ts";
import { NOISE } from "./soil.ts";
import { shared } from "./terrain.ts";

/** From this on, the last number of an instance says that it is a wreck, and the rest of it how hot it still is. */
export const WRECKED = 2;

/**
 * The paint on units and buildings. Every corner knows where it lies on its face (`face`: place
 * and size, see `Kit`), so seams, worn edges, track links and grilles come from the shader and
 * need no textures. They fade out as they get thinner than a pixel.
 */
export function unitMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.34 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = shared.uTime;
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 info; attribute vec4 face; attribute vec3 iTeam; attribute vec4 iInfo; varying vec3 vInfo; varying vec4 vFace; varying vec3 vTeam; varying vec4 vInst; varying vec3 vP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvInfo = info; vFace = face; vTeam = iTeam; vInst = iInfo; vP = position;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", /* glsl */ `#include <common>
        uniform float uTime; varying vec3 vInfo; varying vec4 vFace; varying vec3 vTeam; varying vec4 vInst; varying vec3 vP;
        ${NOISE}
        float skinRough = 0., skinMetal = 0.;
        const float DONE = .9995; // a finished unit has 1, but it can get here a little less
        // a dark line where d is 0, w wide, never sharper than a pixel
        float seam(float d, float w, float px){ return 1. - smoothstep(w, w + max(px, .03), d); }
        vec3 paint(vec3 c, float team){
          vec2 q = vFace.xy, s = floor(abs(vFace.zw)*${GRID.toFixed(1)} + .5)/${GRID.toFixed(1)}; // exactly the same size in every pixel, as patterns are made from it
          float px = max(1e-4, max(length(fwidth(q)), length(fwidth(vP))*.5)), near = 1.-smoothstep(.12, .75, px);
          float n = vnoise(vP.xz*1.7 + vP.y*2.3) , fine = vnoise(vP.xy*4.1 + vP.z*3.7);
          if (vInfo.z < .5) {
            // plates: seams inside a large face, bare metal along its edges
            vec2 to = min(q, s - q);
            float e = min(vFace.z < 0. ? 1e3 : to.x, vFace.w < 0. ? 1e3 : to.y), small = min(s.x, s.y);
            if (s.x < 500. && small > 2.2) {
              float want = clamp(small*.42, 2.6, 13.);
              vec2 n2 = max(floor(s/want + .5), 1.), cell = s/n2, id = floor(q/cell), in2 = fract(q/cell)*cell, d2 = min(in2, cell - in2);
              // no seam where the face itself ends
              if (id.x < .5 && in2.x < cell.x*.5 && vFace.z > 0.) d2.x = 1e3; if (id.x > n2.x - 1.5 && in2.x > cell.x*.5 && vFace.z > 0.) d2.x = 1e3;
              if (id.y < .5 && in2.y < cell.y*.5) d2.y = 1e3; if (id.y > n2.y - 1.5 && in2.y > cell.y*.5) d2.y = 1e3;
              float kind = hash21(id*1.7 + s), wide = .035 + small*.0022, line = seam(min(d2.x, d2.y), wide, px);
              c *= 1. + (kind - .5)*.20*near;
              if (kind > .55) {
                // a lid screwed onto some of the plates
                vec2 f = min(in2, cell - in2) - cell*.17; float o = min(f.x, f.y);
                line = max(line, seam(abs(o), wide*.8, px)*.7);
                c *= 1. + step(0., o)*(kind > .8 ? -.13 : .10)*near;
                vec2 b2 = abs(f - want*.09); c *= 1. - .5*near*(1. - smoothstep(.05, .05 + px, length(b2) - .03));
              }
              c *= 1. - line*.5*near;
            }
            float wear = (1.-smoothstep(0., max(1e-4, min(.20, small*.10)), e + (n - .4)*.16))*near;
            c = mix(c, vec3(.36, .37, .36)*mix(1., .8, fine), wear*.55);
            // rain has left streaks and stains
            c *= 1. - .20*smoothstep(.58, .85, vnoise(vP.xz*.8 + vP.y*.35 + s))*near;
            skinRough = mix((n - .5)*.14, -.10, wear); skinMetal = wear*.25;
          } else if (vInfo.z < 1.5) {
            // track links and tyre treads, rolling with the unit
            float run = (vFace.w < 0. ? q.y : q.x) + min(vInst.w, 0.), k = fract(run/.95), d = abs(k - .5);
            float link = s.x > 500. ? .45 : smoothstep(.30, .40, d); // the side of a belt or wheel has none
            c *= mix(1., mix(2.3, .5, link)*(vFace.w < 0. ? mix(.75, 1.1, smoothstep(.0, .25, abs(fract(q.x/s.x*2.) - .5))) : 1.), near);
            skinRough = .2; skinMetal = .15;
          } else if (vInfo.z < 2.5) { skinRough = -.1; }
          else if (vInfo.z < 3.5) {
            float slat = abs(fract((s.x > s.y ? q.x : q.y)/.62) - .5), rim = min(min(q.x, s.x - q.x), min(q.y, s.y - q.y));
            c = mix(c, mix(vec3(.16, .17, .18), vec3(.008), smoothstep(.17, .24, slat)), near*step(.16, rim));
            c = mix(c, vec3(.22, .23, .24), near*(1. - step(.16, rim)));
          } else {
            vec2 g = abs(fract(q/3. - .5) - .5)*3., f = abs(fract(q/.6 - .5) - .5)*.6;
            c = mix(c, vec3(.33, .37, .40), max(seam(min(g.x, g.y), .1, px), .35*seam(f.x, .015, px)*near));
            c *= .85 + .3*hash21(floor(q/3.) + s);
            skinRough = -.42; skinMetal = .35;
          }
          // dirt thrown up from the ground
          c = mix(c, vec3(.105, .088, .058), team*(1.-smoothstep(.1, 2.0, vP.y + (n - .5)*2.4))*.55);
          return c;
        }`)
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, vTeam*.9, vInfo.x);
        if (vInfo.y < .01) diffuseColor.rgb = paint(diffuseColor.rgb, 1.);
        float over = vP.y - vInst.z; bool holo = vInst.x < DONE && over > 0.;
        if (holo && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y)*2., 4.) > .5) discard;
        float ember = 0.;
        if (vInst.w > 1.5) {
          // burnt out: soot, rust where the paint is gone, and a glow in the cracks that dies down
          float g = dot(diffuseColor.rgb, vec3(.33)), blot = vnoise(vP.xz*.45 + vP.y*.3), fine = vnoise(vP.xy*1.9 + vP.z*1.6), k = blot*.55 + fine*.45, hot = vInst.w - ${WRECKED.toFixed(1)};
          diffuseColor.rgb = mix(mix(vec3(.026, .024, .023), vec3(.135, .066, .034), smoothstep(.42, .72, k)), diffuseColor.rgb*.4 + g*.15, smoothstep(.62, .80, blot)*.55);
          skinRough = .3; skinMetal = -.2; ember = smoothstep(.64, .90, fine*.7 + blot*.3)*hot*hot*hot;
        } else if (vInst.w > .5) { float g = dot(diffuseColor.rgb, vec3(.33)); diffuseColor.rgb = mix(vec3(g), diffuseColor.rgb, .35)*.55; }`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(roughness + skinRough + vInfo.x*.22, .12, 1.);")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = clamp(metalness + skinMetal, 0., 1.)*(1. - vInfo.x*.85); // the team colour must stay a colour")
      // edges are a little rounded, so they catch the light. The way across the face comes from how its place changes from pixel to pixel
      .replace("#include <normal_fragment_maps>", /* glsl */ `#include <normal_fragment_maps>
        {
          vec2 q = vFace.xy, s = abs(vFace.zw), ux = dFdx(q), uy = dFdy(q); float px = length(vec2(length(ux), length(uy))), det = ux.x*uy.y - ux.y*uy.x;
          float w = max(.05, min(.34, min(s.x, s.y)*.16)), on = (1. - smoothstep(.12, .5, px))*step(s.x, 500.)*step(1e-9, abs(det));
          vec2 lo = clamp(1. - q/w, 0., 1.), hi = clamp(1. - (s - q)/w, 0., 1.), b = (hi*hi - lo*lo)*vec2(step(0., vFace.z), step(0., vFace.w));
          vec3 dx = dFdx(vViewPosition), dy = dFdy(vViewPosition);
          if (on > 0.) normal = normalize(normal - (normalize(dx*uy.y - dy*ux.y)*b.x + normalize(dy*ux.x - dx*uy.x)*b.y)*sign(det)*on*.75);
        }`)
      .replace("#include <emissivemap_fragment>", /* glsl */ `
        totalEmissiveRadiance += (vInfo.x > .5 ? vTeam : diffuseColor.rgb)*vInfo.y*(vInst.w > 1.5 ? 0. : vInst.w > .5 || vInst.x < DONE ? .1 : 1.4);
        totalEmissiveRadiance += vec3(1., .72, .50)*vInst.y*vInst.y*.16 + vec3(1., .16, .02)*ember;
        if (holo) { diffuseColor.rgb *= .15; totalEmissiveRadiance = vec3(.05,.26,.15)*(.65+.35*sin(vP.y*1.4-uTime*7.)); }
        else if (vInst.x < DONE) totalEmissiveRadiance += vec3(.12,.5,.3)*(1.-smoothstep(0., 1.2, -over))*step(.06, vInst.x);`);
  };
  return m;
}
