import * as THREE from "three";
import { BARE, BELT, CELLS, CONCRETE, EDGE, GLASS, GRID, GRILLE, HAZARD, HOT, LINK, MESH, PLAIN, PLATE, TREAD } from "./kit.ts";
import { ACROSS, AIR, DAMAGE, FLOOR, FRAMES, LIDS, LINES, RUNES, SIGNS, skins } from "./skins.ts";
import { NOISE } from "./soil.ts";
import { shared } from "./terrain.ts";

/** From this on, the last number of an instance says that it is a wreck, and the rest of it how hot it still is. */
export const WRECKED = 2;
/** A finished unit has 1, but it can get to a pixel a little less. */
const DONE = ".9995";
const f = (n: number) => n.toFixed(4);

/**
 * What each copy of a model brings: `iTeam` its colour and how high the ground under it lies, `iInfo` how much of it is
 * built (from 1 to 2: how far its upgrade has come), how freshly it has been hit, up to where it is solid, and a number that says what it is doing: from 0 down, how far
 * its belts have run, its gun has jumped back or its machines have worked; 1: only remembered; from 2 on a wreck.
 */
const COPY = "attribute vec4 iTeam, iInfo; attribute vec4 color, info, face, move; varying vec4 vInst; varying vec3 vP;";
/** Moves what moves by itself, see the kinds in `kit.ts`: only in what is finished, alive and seen now. */
const MOTION = /* glsl */ `
uniform float uTime; ${NOISE}
vec2 turned(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(p.x*c - p.y*s, p.x*s + p.y*c); }
void motion(inout vec3 p, inout vec3 n){
  float kind = info.w, run = max(0., -iInfo.w); vec4 m = move;
  if (iInfo.w > 1.5) { // a wreck is dented, and a building has come down, here more and there less
    p.y *= 1. + iInfo.y*(.45 + 1.1*vnoise(p.xz*.13 + 5.)); p += (vec3(vnoise(p.zy*.31), vnoise(p.xz*.37 + 3.), vnoise(p.xy*.31 + 7.)) - .5)*(.9 - iInfo.y*5.);
    return;
  }
  if (kind < .5 || iInfo.x < ${DONE} || iInfo.w > .5) return;
  if (kind < 1.5) { // a barrel jumps back: up to 1 the one on the left or the only one, from there the one on the right
    bool right = run > 1.; if (m.y == 0. || (m.y < 0.) == right) p.yz -= vec2(sin(m.z), cos(m.z))*m.x*(right ? run - 1. : run);
  } else if (kind < 2.5) p.yz += m.yx*run/${f(LINK)};
  else if (kind < 3.5) { float a = m.z*run/${f(LINK)}; p.yz = m.yx + turned(p.yz - m.yx, a); n.yz = turned(n.yz, a); }
  else if (kind < 4.5) { float a = m.z*uTime + m.w; p.xz = m.xy + turned(p.xz - m.xy, a); n.xz = turned(n.xz, a); }
  else if (kind < 5.5) p.y += m.x*sin(m.y*run + m.z);
  else if (kind < 6.5) { float a = m.z*uTime; p.xy = m.xy + turned(p.xy - m.xy, a); n.xy = turned(n.xy, a); }
  else if (kind < 7.5) p.xz += m.xy*sin(m.z*run + m.w);
  else p.yz += vec2(m.x*max(0., iInfo.x - 1.), m.y*sin(m.z*run + m.w)); // an upgrade lifts it
}`;

/**
 * The paint on units and buildings. Every corner knows where it lies on its face (`face`: place and size, see `Kit`).
 * From that the shader lays out plates with gaps between them, puts lids, slits and pipes from `skins` on them, and lets
 * paint come off along the edges. What is thinner than a pixel fades out. `depth`: the same shapes, for their shadows.
 */
export function unitMaterial(): { paint: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const paint = new THREE.MeshStandardMaterial({ roughness: 0.56, metalness: 0.3 }), depth = new THREE.MeshDepthMaterial(), { parts, grime } = skins();
  depth.onBeforeCompile = (s) => {
    s.uniforms.uTime = shared.uTime;
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${COPY}${MOTION}`).replace("#include <begin_vertex>", "vec3 transformed = position, along = vec3(0.); vP = position; vInst = iInfo; motion(transformed, along);");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec4 vInst; varying vec3 vP;").replace("#include <clipping_planes_fragment>", `if (vInst.x < ${DONE} && vP.y > vInst.z) discard;`);
  };
  paint.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uTime: shared.uTime, uParts: { value: parts }, uGrime: { value: grime } });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\n${COPY}${MOTION} varying vec4 vTint, vInfo, vFace, vTeam; varying vec3 vUp; vec3 moved;`)
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = normal; moved = position; vUp = normal; motion(moved, objectNormal);")
      .replace("#include <begin_vertex>", "vec3 transformed = moved; vTint = color; vInfo = info; vFace = face; vInst = iInfo; vP = position; vTeam = vec4(iTeam.rgb, (instanceMatrix*vec4(moved, 1.)).y - iTeam.w);");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", /* glsl */ `#include <common>
        uniform float uTime; uniform sampler2D uParts, uGrime;
        varying vec4 vTint, vInfo, vFace, vTeam, vInst; varying vec3 vP, vUp;
        ${NOISE}
        float skinRough = 0., skinMetal = 0., skinLit = 1.;
        vec2 slope = vec2(0.); // of the surface, to the right and up on its face
        const vec3 METAL = vec3(.34, .345, .34);
        /** Where a row of plates is cut. The ends of a face stay where they are. */
        float cut(float i, float n, float k){ return i < .5 || i > n - .5 ? i : i + (hash21(vec2(i*1.31 + .7, k)) - .5)*.5; }
        /** The plate at q in a row of n, w wide each: from where to where it goes. */
        vec2 plate(float q, float n, float w, float k, out float i){ float x = q/w; i = clamp(floor(x), 0., n - 1.); if (x < cut(i, n, k)) i -= 1.; else if (x > cut(i + 1., n, k)) i += 1.; return vec2(cut(i, n, k), cut(i + 1., n, k))*w; }
        vec3 surface(vec3 c, float team){
          vec2 q = vFace.xy, s = floor(abs(vFace.zw)*${GRID.toFixed(1)} + .5)/${GRID.toFixed(1)}; // exactly the same size in every pixel, as patterns are made from it
          float skin = floor(mod(vInfo.z + .5, 16.)), own = floor((vInfo.z + .5)/16.);
          bool flat2 = s.x < 400. && s.y < 400.;
          vec2 qx = dFdx(q), qy = dFdy(q);
          float px = max(1e-4, length(fwidth(vP))*.6), near = 1. - smoothstep(.10, .55, px), size = min(s.x, s.y), up = vUp.y;
          vec2 at = flat2 ? q + own*3.7 : vec2(vP.x + vP.z*.8, vP.y - vP.z*.6);
          vec4 g = texture2D(uGrime, at/23. + own*.137), g2 = texture2D(uGrime, at.yx/7.3 + own*.31);
          float chip = g2.b*.65 + g.b*.35;
          if (skin == ${f(PLATE)} || skin == ${f(HAZARD)}) {
            vec2 to = min(q, s - q);
            float rim = flat2 ? min(vFace.z < 0. ? 1e3 : to.x, vFace.w < 0. ? 1e3 : to.y) : 1e3;
            if (skin == ${f(HAZARD)}) { float w = clamp(size*1.3, .5, 2.6); c = mix(vec3(.018), c, smoothstep(-.06, .06, abs(fract((q.x + q.y)/w) - .5) - .25)); }
            else if (flat2 && size > 2.) {
              // plates: columns, each cut into its own rows
              float want = clamp(size*.55, 2.3, 7.), i, j, nx = max(1., floor(s.x/want + .5)), key = own + s.x*.37;
              vec2 cx = plate(q.x, nx, s.x/nx, key, i);
              float tall = want*(.62 + .7*hash21(vec2(i + .3, key*1.7))), ny = max(1., floor(s.y/tall + .5));
              vec2 cy = plate(q.y, ny, s.y/ny, key + i*3.1, j), lo = vec2(cx.x, cy.x), hi = vec2(cx.y, cy.y), c2 = hi - lo, a = q - lo, b = hi - q, d = min(a, b);
              float h1 = hash21(vec2(i*1.7 + key, j*2.3 + .7)), h2 = hash21(vec2(j*3.1 + key*.7, i*1.9 + 4.1)), h3 = hash21(vec2(i*5.3 + 2.2, j*1.3 + key));
              // no gap where the face itself ends
              if ((i < .5 && a.x < b.x) || (i > nx - 1.5 && b.x < a.x)) d.x = vFace.z < 0. ? d.x : 1e3;
              if ((j < .5 && a.y < b.y) || (j > ny - 1.5 && b.y < a.y)) d.y = 1e3;
              float gap = min(d.x, d.y), w = .035 + size*.0016, deep = 1. - smoothstep(w, w + max(px, .03), gap);
              c *= 1. + (h1 - .5)*mix(.30, .14, team)*near;
              vec2 e = vec2(a.x < b.x ? 1. : -1., a.y < b.y ? 1. : -1.);
              slope += (d.x < d.y ? vec2(e.x, 0.) : vec2(0., e.y))*(1. - smoothstep(0., .16, gap))*.8*near;
              // the plate behind the lower edge of the one above is dirtier, and paint comes off along the gap
              float worn = (1. - smoothstep(.0, .26, gap + (chip - .45)*1.1))*near;
              c = mix(c, METAL, worn*.6); skinMetal += worn*.3;
              c *= 1. - deep*.72*near; skinLit *= 1. - deep*.5*near;
              // what is mounted on it
              float room = min(c2.x, c2.y), pick = -1.;
              if (team > .5) { if (room > 1.7) { if (h2 < .20) pick = ${f(RUNES)}; else if (h2 < .30) pick = ${f(SIGNS)}; else if (h2 < .52) pick = ${f(DAMAGE)}; } }
              else if (room > 1.25) { if (h2 < .20) pick = ${f(LIDS)}; else if (h2 < .33) pick = ${f(AIR)}; else if (h2 < .43) pick = ${f(LINES)}; else if (h2 < .58) pick = ${f(FRAMES)}; else if (h2 < .68) pick = ${f(SIGNS)}; else if (h2 < .82) pick = ${f(DAMAGE)}; }
              if (pick >= 0. && near > 0.) {
                bool lying = c2.x >= c2.y; float k = clamp(room*.92, 1., 6.4), n = clamp(floor((lying ? c2.x : c2.y)/k), 1., pick == ${f(AIR)} || pick == ${f(FRAMES)} ? 4. : 1.);
                vec2 m = a - c2*.5; if (n > 1.5) { if (lying) m.x = (fract(m.x/k + n*.5) - .5)*k + (abs(m.x) > n*k*.5 ? 99. : 0.); else m.y = (fract(m.y/k + n*.5) - .5)*k + (abs(m.y) > n*k*.5 ? 99. : 0.); }
                vec2 l = m/k; float flip = h3 > .5 && (pick < ${f(SIGNS)} || pick >= ${f(DAMAGE)}) ? -1. : 1.;
                if (max(abs(l.x), abs(l.y)) < .5) {
                  float which = pick + floor(h1*7.99);
                  vec4 t = textureGrad(uParts, (vec2(mod(which, ${f(ACROSS)}), floor(which/${f(ACROSS)})) + vec2(l.x*flip, l.y) + .5)/${f(ACROSS)}, qx/(k*${f(ACROSS)}), qy/(k*${f(ACROSS)}));
                  slope += (t.rg - .5)*vec2(flip, 1.)*3.4*near;
                  c = mix(c, c*min(1., t.b*2.), near); c = mix(c, vec3(.60, .60, .57), max(0., t.b*2. - 1.)*(pick == ${f(SIGNS)} || pick == ${f(RUNES)} ? (1. - smoothstep(.42, .70, chip))*.85 : .35)*near);
                  c = mix(c, METAL, t.a*.8*near); skinMetal += t.a*.4*near; skinRough -= t.a*.12*near;
                }
              }
            }
            // paint has come off along the edges of the face, first down to the primer
            float edge = rim + (chip - .5)*1.15*min(1., size*.4), off = (1. - smoothstep(.02, .10, edge))*near;
            c = mix(c, vec3(.10, .072, .058), (1. - smoothstep(.06, .17, edge))*near*.55); c = mix(c, METAL, off*.85); skinMetal += off*.35; skinRough += (g2.r - .5)*.22 - off*.16;
            float line = smoothstep(.25, .75, g2.a)*near*step(.45, g.r); c = mix(c, METAL, line*.35);
          } else if (skin == ${f(EDGE)}) {
            // an edge that has been rounded off by wear: bare here and there
            float off = smoothstep(.45, .56, chip)*mix(.30, 1., near);
            c = mix(c*1.12, METAL*1.1, off*.72); skinMetal += off*.4; skinRough -= off*.18;
          } else if (skin == ${f(BELT)}) {
            // links and treads from afar, rolling with the unit
            float k = abs(fract((vP.z*sign(up + .001) + min(vInst.w, 0.))/${f(LINK)}) - .5);
            c *= mix(1., mix(1.9, .5, smoothstep(.18, .30, k)), (1. - smoothstep(.15, .7, px))*smoothstep(.3, .7, abs(up)));
            skinRough = .25;
          } else if (skin == ${f(TREAD)}) {
            c *= .75 + g2.r*.6; float off = smoothstep(.50, .62, chip)*near; c = mix(c, METAL*.75, off*.5); skinRough = .16 - off*.2; skinMetal = .25;
          } else if (skin == ${f(PLAIN)} || skin == ${f(BARE)}) {
            c *= .86 + .28*g2.r; float off = smoothstep(.56, .66, chip)*near; c = mix(c, METAL, off*.4); c = mix(c, METAL, smoothstep(.3, .8, g2.a)*near*.3); skinRough = -.10 + (g.r - .5)*.3; skinMetal = .32;
          } else if (skin == ${f(GRILLE)}) {
            vec2 a = min(q, s - q); float frame = step(.16, min(a.x, a.y)), x = (s.x > s.y ? q.x : q.y)/.5, k = abs(fract(x) - .5);
            c = mix(c, mix(vec3(.13, .14, .145), vec3(.006), smoothstep(.20, .28, k)), near*frame); c = mix(c, vec3(.17, .18, .19), near*(1. - frame));
            slope += (s.x > s.y ? vec2(1., 0.) : vec2(0., 1.))*(smoothstep(.02, .2, k)*sign(fract(x) - .5))*-.9*near*frame*(1. - smoothstep(.2, .28, k));
          } else if (skin == ${f(CELLS)}) {
            vec2 cell = floor(q/1.42), l = abs(fract(q/1.42) - .5)*1.42, bar = abs(fract(q/vec2(.473, .16)) - .5)*vec2(.473, .16);
            float h = hash21(cell + s + own); c *= .7 + .7*h; c = mix(c, c.bgr*vec3(.5, .8, 1.3), h*.22);
            c = mix(c, vec3(.40, .43, .46), max(smoothstep(.66, .69, max(l.x, l.y))*near, .30*(1. - smoothstep(.012, .03, bar.x))*near));
            c = mix(c, vec3(.12, .10, .075), smoothstep(.55, .85, g.r)*.35); skinRough = -.40 + g.r*.16; skinMetal = .30;
          } else if (skin == ${f(CONCRETE)}) {
            c *= .72 + g.r*.36 + g2.b*.24; c = mix(c, c*vec3(.70, .66, .60), smoothstep(.45, .8, g.g)*(1. - max(0., up))*.7);
            slope += (g2.rb - .5)*.5*near; float h = hash21(vec2(own + s.x, s.y*1.7 + floor(vP.x*.21) + floor(vP.z*.21)*3.1));
            if (flat2 && up > .7 && size > 4.) {
              vec2 a = min(q, s - q); float rim = min(a.x, a.y);
              if (h > .62) { // what is painted on it, or let into it
                float k = clamp(size*.72, 3., 8.), which = ${f(FLOOR)} + floor(fract(h*17.)*7.99); vec2 l = (q - s*.5)/k;
                if (max(abs(l.x), abs(l.y)) < .5) { vec4 t = textureGrad(uParts, (vec2(mod(which, ${f(ACROSS)}), floor(which/${f(ACROSS)})) + l + .5)/${f(ACROSS)}, qx/(k*${f(ACROSS)}), qy/(k*${f(ACROSS)})); slope += (t.rg - .5)*2.6*near; c = mix(c, c*min(1., t.b*2.), near); c = mix(c, vec3(.52, .40, .13), max(0., t.b*2. - 1.)*(1. - smoothstep(.40, .62, chip))*near); c = mix(c, METAL, t.a*.7*near); }
              }
              c = mix(c, vec3(.045, .042, .038), (1. - smoothstep(.0, .5, rim + (g2.r - .5)*.9))*.55);
            }
            skinRough = .34; skinMetal = -.3;
          } else if (skin == ${f(GLASS)}) {
            vec2 n = max(vec2(1.), floor(s/vec2(1.9, 2.6) + .5)), l = abs(fract(q/s*n) - .5)*s/n, pane2 = floor(q/s*n); float bar = flat2 ? smoothstep(.0, .05 + px, min(s.x/n.x*.5 - l.x, s.y/n.y*.5 - l.y) - .05) : 1.;
            c *= mix(.12, 1., bar)*(.75 + .5*hash21(pane2 + own)); skinLit = bar*(.45 + .75*hash21(pane2*1.7 + own + 3.)); skinRough = mix(0., -.47, bar) + g.r*.1; skinMetal = .25*bar;
          } else if (skin == ${f(MESH)}) {
            vec2 m = abs(fract(at/.56) - .5); float hole = (1. - smoothstep(.29, .35, max(m.x, m.y)))*(1. - smoothstep(.07, .30, px));
            c = mix(c*mix(.62, 1., 1. - smoothstep(.07, .30, px)), vec3(.008), hole*.92); skinLit = 1. - hole*.8; skinMetal = .25;
          } else if (skin == ${f(HOT)}) {
            float t = uTime*.02, crust = texture2D(uGrime, vP.xz/31. + vec2(t, t*.6)).r*.6 + texture2D(uGrime, vP.zx/13. - vec2(t*.7, t*1.3)).b*.4; skinLit = mix(1.35, .10, smoothstep(.44, .56, crust)); c *= mix(vec3(1.1, 1., .8), vec3(.4, .14, .06), smoothstep(.44, .56, crust));
          }
          if (skin != ${f(HOT)} && skin != ${f(GLASS)}) {
            // rain has left streaks on what stands upright, dust lies on what lies flat, and mud sticks to what is near the ground
            c *= 1. - .34*smoothstep(.50, .74, g.g)*smoothstep(.25, .75, 1. - abs(up))*mix(.5, 1., near);
            c = mix(c, vec3(.17, .145, .105), smoothstep(.42, .72, g.r)*max(0., up)*mix(.26, .14, team));
            c *= .90 + .22*g.r;
            c = mix(c, vec3(.088, .070, .046)*(.7 + .6*g2.r), (1. - smoothstep(.0, 3.4, vTeam.w + (g.r - .5)*5.))*.72*(skin == ${f(CONCRETE)} ? .6 : 1.));
          }
          return c;
        }`)
      .replace("#include <color_fragment>", /* glsl */ `
        diffuseColor.rgb = mix(vTint.rgb*vTint.rgb, vTeam.rgb*.86, vInfo.x);
        diffuseColor.rgb = surface(diffuseColor.rgb, vInfo.x);
        float over = vP.y - vInst.z; bool holo = vInst.x < ${DONE} && over > 0.;
        float ember = 0.;
        if (vInst.w > 1.5) {
          // burnt out: soot, rust where the paint is gone, and a glow in the cracks that dies down
          vec4 g = texture2D(uGrime, vP.xz/19. + vP.y*.06), g2 = texture2D(uGrime, vP.xy/6.1 + vP.z*.13); float hot = max(0., (vInst.w - ${(WRECKED + 0.5).toFixed(1)})*2.), k = g.r*.5 + g2.b*.5;
          vec2 e = vP.xz + vP.y*vec2(.8, .55); float crack = abs(vnoise(e*.58)*.7 + vnoise(e.yx*1.45 + 7.)*.3 - .5), wide = .012 + length(fwidth(e))*.045;
          vec3 was = diffuseColor.rgb; float grey = dot(was, vec3(.33));
          diffuseColor.rgb = mix(mix(vec3(.020, .018, .017), vec3(.140, .062, .028), smoothstep(.45, .66, k)), mix(vec3(grey), was, .45)*.42, smoothstep(.50, .66, g.r)*.6);
          skinRough = .3; skinMetal = -.2; skinLit = 0.; ember = ((1. - smoothstep(wide*.3, wide, crack))*.9 + (1. - smoothstep(.0, .14, crack))*.10)*smoothstep(.44, .66, vnoise(e*.23 + 31.))*hot*hot;
        } else if (vInst.w > .5) { float g = dot(diffuseColor.rgb, vec3(.33)); diffuseColor.rgb = mix(vec3(g), diffuseColor.rgb, .35)*.55; }`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(roughness + skinRough + vInfo.x*.14, .06, 1.);")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = clamp(metalness + skinMetal, 0., 1.)*(1. - vInfo.x*.72); // the team colour must stay a colour")
      // the way across the face comes from how its place changes from pixel to pixel
      .replace("#include <normal_fragment_maps>", /* glsl */ `
        {
          vec2 ux = dFdx(vFace.xy), uy = dFdy(vFace.xy); vec3 dx = dFdx(vViewPosition), dy = dFdy(vViewPosition); float det = ux.x*uy.y - ux.y*uy.x;
          if (abs(det) > 1e-9 && dot(slope, slope) > 0.) normal = normalize(normal + (normalize(dx*uy.y - dy*ux.y)*slope.x + normalize(dy*ux.x - dx*uy.x)*slope.y)*sign(det));
        }`)
      .replace("#include <emissivemap_fragment>", /* glsl */ `
        totalEmissiveRadiance += (vInfo.x > .5 ? vTeam.rgb : vTint.rgb*vTint.rgb)*vInfo.y*.01*skinLit*(vInst.w > 1.5 ? 0. : vInst.w > .5 || vInst.x < ${DONE} ? .1 : 1.4);
        totalEmissiveRadiance += vec3(1., .72, .50)*max(0., vInst.y)*vInst.y*.16 + vec3(1., .16, .02)*ember;
        if (holo) { diffuseColor.rgb *= .15; totalEmissiveRadiance = vec3(.05, .26, .15)*(.65 + .35*sin(vP.y*1.4 - uTime*7.)); }
        else if (vInst.x < ${DONE}) totalEmissiveRadiance += vec3(.12, .5, .3)*(1. - smoothstep(0., 1.2, -over))*step(.06, vInst.x);`)
      // less light gets into corners: little of the sky, and somewhat less of the sun
      .replace("#include <aomap_fragment>", "{ float open = vTint.a; reflectedLight.indirectDiffuse *= open; reflectedLight.indirectSpecular *= open*open; reflectedLight.directDiffuse *= mix(1., open, .42); reflectedLight.directSpecular *= mix(1., open, .6); }")
      // of what is not built yet only every fourth pixel is drawn. The others are dropped last: until then they help to tell how things change from pixel to pixel
      .replace("#include <dithering_fragment>", "#include <dithering_fragment>\nif (holo && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y)*2., 4.) > .5) discard;");
  };
  return { paint, depth };
}
