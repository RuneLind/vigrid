import * as THREE from "three";
import { sectorSide } from "../llm/places.ts";
import { CLIFF, LITTER, MEADOW, SAND, SCREE, SLAB, SOIL, SPREAD, TURF } from "./earth.ts";
import { SHAPE, type Relief } from "./relief.ts";
import { LAND } from "./soil.ts";
import { FOG, shared } from "./terrain.ts";

const f = (n: number) => n.toFixed(4);
/** The colour of what is not grass, which has one of its own at each place. */
const EARTH = "vec3(.150, .116, .078)", STONE = "vec3(.168, .158, .146)", BEACH = "vec3(.262, .232, .168)", NEEDLES = "vec3(.088, .078, .050)", ROCK = "vec3(.158, .150, .144)", SNOW = "vec3(.56, .62, .68)";

/**
 * How the land is painted. From the bottom up: earth, grass, what falls from trees, scree, sand and rock. Each covers what
 * is under it first where that is low and itself stands high, so that stones lie in the grass and blades hang over the edge.
 */
export function ground(relief: Relief): THREE.Material {
  const m = new THREE.MeshLambertMaterial(), { size } = relief, side = sectorSide(size).toFixed(1);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, { uShape: relief.uShape, uForm: { value: relief.form.texture } });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nvarying vec3 vW; ${SHAPE(size)}`).replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0., 1., 0.);").replace("#include <begin_vertex>", "vec3 transformed = vW = landAt(position);");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", /* glsl */ `#include <common>
        varying vec3 vW; varying vec2 vMap; uniform sampler2D uForm, uMarks, uSoil; uniform sampler2DArray uTops, uBumps; ${LAND(size)}${FOG(size)}
        vec3 facing; float open, shine, shadow, near;
        // what has been laid so far: its colour, how high it stands, how it slopes and how open it lies
        vec3 topC = vec3(0.), topT = vec3(0.); float topH = -1., topO = 1.;
        /** Lays something over it. w: how much of it there is, q: where in its picture, dx, dy: how that changes from pixel to pixel, U, V: the way right and up in the picture */
        void lay(float w, float layer, vec3 tint, float soft, vec2 q, vec2 dx, vec2 dy, vec3 U, vec3 V){
          vec4 t = textureGrad(uTops, vec3(q, layer), dx, dy); float k = topH < 0. ? 1. : smoothstep(.5 - soft, .5 + soft, mix(-.1 - soft*.5, 1.1 + soft*.5, w) + (t.a - topH)*.5*(1. - soft));
          if (k <= 0.) return;
          vec4 b = near > 0. ? textureGrad(uBumps, vec3(q, layer), dx, dy) : vec4(.5, .5, 1., 1.); vec2 s = b.rg*2. - 1.; // from far up they are too small to be seen
          topC = mix(topC, tint*t.rgb*2., k); topH = mix(max(topH, 0.), t.a, k); topT = mix(topT, U*s.x + V*s.y, k); topO = mix(topO, b.b, k);
        }`)
      .replace("#include <color_fragment>", /* glsl */ `
        vec2 p = vW.xz, uv = vMap/WORLD; const mat2 A = mat2(.80,.60,-.60,.80), B = mat2(.28,.96,-.96,.28);
        vec4 form = texture2D(uForm, uv), grass = texture2D(uColor, uv), land = texture2D(uLand, uv), part = texture2D(uParts, uv);
        vec3 n0 = normalize(form.xyz*2. - 1.), c; facing = n0; open = .30 + .70*land.a; shine = land.b;
        float h = vW.y, px = length(fwidth(p)), dry = step(0., h);
        shadow = mix(1., .3 + .7*texture2D(uFog, uv).r, uFogOn); // weak where the player does not see now, or the land could not be read there
        vec4 g1 = texture2D(uSoil, p/61.), g2 = texture2D(uSoil, B*p/223.); float far = smoothstep(.06, .45, px), soft = mix(.09, .5, far);
        // snow lies high up, and is as white on the strategic map as from close up
        float snow = smoothstep(84., 104., h + (g1.r - .5)*22. + (g2.r - .5)*20.)*smoothstep(.62, .86, n0.y), white = 0.;
        if (uStrat < 1.) {
          vec2 dx = dFdx(p), dy = dFdy(p), mark = texture2D(uMarks, uv).rg; vec3 wx = dFdx(vW), wy = dFdy(vW);
          near = 1. - smoothstep(.20, .32, px); float track = smoothstep(.10, .55, mark.r + (g1.r - .5)*.3*mark.r), burnt = clamp(mark.g*1.3 + (g1.r - .5)*mark.g*1.2, 0., 1.);
          float rock = clamp(grass.a*1.3 - smoothstep(.70, .93, n0.y)*.66*step(.02, grass.a), 0., 1.), bare = clamp(max(part.r, max(track*.80, burnt)), 0., 1.), cut = 1. - max(track*.5, burnt);
          const vec3 X = vec3(1., 0., 0.), Y = vec3(0., 1., 0.), Z = vec3(0., 0., 1.), Ax = vec3(.80, 0., -.60), Ay = vec3(.60, 0., .80), Bx = vec3(.28, 0., -.96), By = vec3(.96, 0., .28);
          if (bare > .03) lay(1., ${f(SOIL)}, ${EARTH}*(.80 + .40*land.a)*mix(1., .74, track), soft, p/${f(SPREAD[SOIL]!)}, dx/${f(SPREAD[SOIL]!)}, dy/${f(SPREAD[SOIL]!)}, X, Z);
          if (bare < .99) { bool lush = land.g + (g1.a - .5)*.5 > .5; float w = lush ? ${f(SPREAD[MEADOW]!)} : ${f(SPREAD[TURF]!)}; lay(1. - bare, lush ? ${f(MEADOW)} : ${f(TURF)}, grass.rgb*grass.rgb, soft, A*p/w, A*dx/w, A*dy/w, Ax, Ay); }
          if (part.a > .03) lay(part.a*cut, ${f(LITTER)}, ${NEEDLES}, soft, B*p/${f(SPREAD[LITTER]!)}, B*dx/${f(SPREAD[LITTER]!)}, B*dy/${f(SPREAD[LITTER]!)}, Bx, By);
          if (part.g > .03) lay(part.g, ${f(SCREE)}, ${STONE}, soft, p/${f(SPREAD[SCREE]!)}, dx/${f(SPREAD[SCREE]!)}, dy/${f(SPREAD[SCREE]!)}, X, Z);
          if (part.b > .03) lay(part.b, ${f(SAND)}, ${BEACH}, soft, B*p/${f(SPREAD[SAND]!)}, B*dx/${f(SPREAD[SAND]!)}, B*dy/${f(SPREAD[SAND]!)}, Bx, By);
          if (rock > .03) {
            vec3 tint = ${ROCK}*(.62 + .62*form.a)*(.86 + .28*g2.r);
            if (n0.y > .70 + (g1.r - .5)*.3) lay(rock, ${f(SLAB)}, tint*1.08, soft, A*p/${f(SPREAD[SLAB]!)}, A*dx/${f(SPREAD[SLAB]!)}, A*dy/${f(SPREAD[SLAB]!)}, Ax, Ay);
            else if (abs(n0.x) + (g1.a - .5)*.24 > abs(n0.z)) lay(rock, ${f(CLIFF)}, tint, soft, vW.zy/${f(SPREAD[CLIFF]!)}, wx.zy/${f(SPREAD[CLIFF]!)}, wy.zy/${f(SPREAD[CLIFF]!)}, Z, Y);
            else lay(rock, ${f(CLIFF)}, tint, soft, vW.xy/${f(SPREAD[CLIFF]!)} + .37, wx.xy/${f(SPREAD[CLIFF]!)}, wy.xy/${f(SPREAD[CLIFF]!)}, X, Y);
          }
          // from further up single blades are gone, and tussocks and hollows show instead
          if (far > .02) { const float W = 7.3; vec4 t = textureGrad(uTops, vec3(B*p/(${f(SPREAD[TURF]!)}*W), ${f(MEADOW)}), B*dx/(${f(SPREAD[TURF]!)}*W), B*dy/(${f(SPREAD[TURF]!)}*W)); topC *= mix(1., .55 + .90*t.g, far*.75*(1. - rock)); }
          // larger patches, so that no picture is seen to repeat
          c = topC*(1. + (g1.r - .5)*.42 + (g2.r - .5)*.50); c = mix(c, c*vec3(1.13, .99, .80), smoothstep(.44, .70, g1.a*.5 + g2.a*.5)*.45*(1. - rock));
          topO = mix(1., topO, near); open *= topO; c *= mix(1., topO, .30);
          // first in what is low
          if (snow > 0.) { white = smoothstep(.36 - soft*.3, .60 + soft*.3, snow + (.45 - topH)*.35); c = mix(c, ${SNOW}*(.94 + .12*g1.r), white); topT *= 1. - .75*white; }
          c = mix(c, vec3(.013, .012, .011)*(.5 + 1.1*g1.r + topH), burnt*.93);
          facing = normalize(mix(n0 - topT*near, n0, uStrat));
        } else {
          c = mix(mix(mix(mix(grass.rgb*grass.rgb, ${EARTH}, part.r), ${NEEDLES}, part.a), ${BEACH}, part.b), ${ROCK}, grass.a);
          white = smoothstep(.36 - soft*.3, .60 + soft*.3, snow); c = mix(c, ${SNOW}*(.94 + .12*g1.r), white);
        }
        // wet along the water, and dark under it
        c *= 1. - .42*(1. - smoothstep(-.4, 1.7, h)); c = mix(c, vec3(.020, .054, .058), 1. - smoothstep(-13., -.5, h));
        if (uStrat > 0.) {
          // strategic map: flatter colours, contour lines, sector grid
          float cl = abs(fract(h/11.-.5)-.5) / max(fwidth(h/11.), 1e-4), slope = 1. - n0.y;
          vec3 chart = mix(vec3(.080,.105,.075), vec3(.205,.196,.150), smoothstep(0., 90., h));
          chart = mix(chart, vec3(.108,.104,.103), smoothstep(.06,.2,slope)*.8);
          chart = mix(vec3(.030,.062,.080), mix(chart, ${SNOW}, white), dry);
          // no tree is drawn from this far up: a wood is a dark, uneven patch
          vec4 crowns = texture2D(uSoil, p/71.); float wood = smoothstep(.35, .75, part.a + (crowns.r - .5)*.7)*dry;
          c = mix(c, vec3(.030, .050, .020)*(.45 + 1.1*crowns.r), wood*uStrat*.85);
          c = mix(c, chart, uStrat*mix(.42, .20, wood)); c *= mix(1., .74, (1.-smoothstep(.0,1.3,cl))*dry*uStrat);
          vec2 gw = abs(fract(p/${side}-.5)-.5) / max(vec2(1e-4), fwidth(p/${side}));
          float line = (1.-min(1., min(gw.x,gw.y)))*uStrat; c = mix(c + vec3(.10,.13,.14)*line*.32, c*(1. - line*.32), white); // on snow a light line would not be seen
        }
        diffuseColor.rgb = c;`)
      .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix*vec4(facing, 0.)).xyz);")
      .replace("#include <lights_fragment_begin>", THREE.ShaderChunk.lights_fragment_begin.replace("directionalLightShadow.shadowIntensity", "directionalLightShadow.shadowIntensity*shadow"))
      // less light from the sky in a gorge, and wet sand shines
      .replace("#include <aomap_fragment>", "reflectedLight.indirectDiffuse *= open; reflectedLight.directDiffuse += directLight.color*pow(max(0., dot(normal, normalize(directLight.direction + geometryViewDir))), 50.)*shine*.06*(1. - uStrat);")
      .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
  };
  m.customProgramCacheKey = () => `ground ${size.name}`;
  return m;
}
