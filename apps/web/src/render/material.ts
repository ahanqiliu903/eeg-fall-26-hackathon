import { MeshLambertMaterial, ShaderMaterial, type DataTexture } from 'three'

/** Per-viewport uniforms shared by the materials below. */
export interface Env { night: { value: number }; xray: { value: number }; time: { value: number } }
export const newEnv = (): Env => ({ night: { value: 0 }, xray: { value: 0 }, time: { value: 0 } })

/** Height left of a building that was cut away, so its footprint stays readable. */
export const STUB_M = 4

const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }`

function patched(env: Env, color: string, vertexColors: boolean, diffuse: string, emissive = '', vertex?: { head: string; body: string; uniforms: Record<string, { value: unknown }> }) {
  const m = new MeshLambertMaterial({ color, vertexColors })
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uNight: env.night, uXray: env.xray, uTime: env.time }, vertex?.uniforms)
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec2 vU;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.)).xyz; vU = uv;')
    if (vertex) s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + vertex.head)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertex.body).replace('vU = uv;', 'vU = vec2(uv.x, uv.x > -.5 ? transformed.y : uv.y);')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec2 vU; uniform float uNight, uXray, uTime;${vertex ? 'varying float vCut;' : ''}${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${diffuse}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${emissive}`)
  }
  // Every patch shares one callback source, which is what three.js keys programs by.
  m.customProgramCacheKey = () => diffuse + emissive + (vertex?.body ?? '')
  return m
}
export const groundMaterial = (env: Env) => patched(env, '#6f8052', false, `
  float g = vnoise(vW.xz * .006) * .6 + vnoise(vW.xz * .03) * .28 + vnoise(vW.xz * .35) * .12;
  diffuseColor.rgb = mix(vec3(.15,.215,.09), vec3(.25,.285,.13), smoothstep(.3, .75, g));`)

/** Wall UVs are metres, so the window grid keeps one size on every building. Roofs carry uv -1. */
export const buildingMaterial = (env: Env) => patched(env, '#ffffff', true, `
  vec2 cell = vU / vec2(3.6, 3.3), f = fract(cell), fw = fwidth(cell);
  float near = 1. - smoothstep(.25, .8, max(fw.x, fw.y));
  float pane = step(-.5, vU.x) * step(.18, f.x) * step(f.x, .8) * step(.3, f.y) * step(f.y, .78);
  diffuseColor.rgb *= mix(1., mix(.78, .42, near), mix(step(-.5, vU.x) * .5, pane, near));`, `
  float lit = step(.62, h21(floor(cell) + 7.));
  totalEmissiveRadiance += vec3(1., .72, .38) * uNight * (1. - uXray) * mix(step(-.5, vU.x) * .1, pane * lit, near) * .85;`)

/** The same city from the sidewalk: shop windows at street level, then stone courses and framed panes.
 * `cut` holds one value per building and sinks those in the way to STUB_M. */
export const facadeMaterial = (env: Env, cut: DataTexture) => patched(env, '#ffffff', true, `
  float church = step(15000., vU.x), wall = step(-.5, vU.x), shop = wall * step(vU.y, 4.7) * (1. - church);
  vec2 cell = vU / vec2(2.7, 3.6), f = fract(cell), fw = fwidth(cell);
  float near = 1. - smoothstep(.25, .8, max(fw.x, fw.y)), seed = h21(floor(cell) + 7.);
  vec2 d = abs(f - vec2(.5, .52));
  float frame = wall * step(d.x, .33) * step(d.y, .33), pane = frame * step(d.x, .285) * step(d.y, .295) * step(.018, d.x);
  float course = smoothstep(.06, .0, abs(f.y - .05)) * near * wall;
  // Shopfronts: wide glass between piers, a sign band above it and a kick plate below.
  float bay = fract(vU.x / 6.2), b = abs(bay - .5), glass = step(b, .42) * step(.55, vU.y) * step(vU.y, 3.5) * step(.012, abs(b - .21));
  float band = step(b, .45) * step(3.7, vU.y) * step(vU.y, 4.3), lip = step(4.45, vU.y);
  float id = h21(vec2(floor(vU.x / 6.2), 3.));
  vec3 base = diffuseColor.rgb, upper = base * mix(1. - .5 * wall * .62, (1. - frame * .28) * (1. - pane * .52) * (1. + course * .1), near);
  vec3 awning = id < .3 ? vec3(.05, .07, .09) : id < .55 ? vec3(.16, .03, .035) : id < .8 ? vec3(.03, .08, .06) : base * .7;
  vec3 street = mix(mix(mix(base * .8, mix(vec3(.012, .018, .022), vec3(.045, .06, .07), smoothstep(.35, .95, fract(vU.x * .07 + vU.y * .14))), glass), awning, band), base * 1.08, lip);
  diffuseColor.rgb = mix(upper, street, shop);
  // Tall pointed windows between buttresses.
  float arch = abs(fract(vU.x / 4.4) - .5) * 4.4, rise = fract((vU.y - 2.5) / 13.5) * 13.5, lancet = step(arch, .95) * step(1., rise) * step(rise + arch * arch * 2.6, 11.) * step(2.5, vU.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, base * mix(1., .32, lancet * step(.07, arch)) * (1. + .12 * step(1.75, arch)), church * wall);
  diffuseColor.rgb = mix(diffuseColor.rgb, base * .9 + .05, vCut * (1. - wall));`, `
  float lit = step(.6, seed), glow = uNight * uNight * (1. - uXray);
  totalEmissiveRadiance += vec3(1., .74, .42) * glow * mix(wall * .1, (1. - church) * pane * lit * (.55 + .45 * h21(floor(cell) + 31.)), near) * .5 * (1. - shop);
  totalEmissiveRadiance += vec3(1., .82, .56) * shop * glass * (.02 + .42 * uNight * uNight) * (1. - uXray * .85) * (.45 + .55 * id) * smoothstep(.3, 2.8, vU.y + 1.);
  totalEmissiveRadiance += vec3(.9, .5, .3) * church * lancet * uNight * .1 * (1. - uXray);
  totalEmissiveRadiance += vCut * (1. - wall) * base * .16 * (1. - uXray * .6);`, {
  // Setbacks keep their order as they sink, so roofs never share a plane.
  head: 'attribute float aTag; uniform sampler2D uCut; varying float vCut;', uniforms: { uCut: { value: cut } },
  body: `vCut = smoothstep(0., 1., texelFetch(uCut, ivec2(int(aTag + .5), 0), 0).r); float over = transformed.y - ${STUB_M.toFixed(1)};
  if (over > 0.) transformed.y -= over * vCut * .985;
  if (uv.x < -2.) transformed.y -= vCut * 1.6;`,
})

export const waterMaterial = (env: Env) => patched(env, '#ffffff', false, `
  float w = vnoise(vW.xz * .035 + vec2(uTime * .05, 0.)) * .6 + vnoise(vW.xz * .13 - vec2(0., uTime * .12)) * .4;
  diffuseColor.rgb = mix(vec3(.045,.13,.17), vec3(.10,.23,.27), w);
  float glint = vnoise(vW.xz * vec2(.09, .3) + uTime * .25);
  diffuseColor.rgb += (1. - uNight) * (.05 * smoothstep(.6, .9, w) + .07 * smoothstep(.8, .95, glint));`)

/** Lane strips: X-Ray colour, closure hatching, hover and selection outline. Data comes per lane from textures. */
export function laneOverlayMaterial(env: Env, color: DataTexture, flags: DataTexture, width: number) {
  return new ShaderMaterial({
    transparent: true, depthWrite: false, side: 2,
    uniforms: { uColor: { value: color }, uFlags: { value: flags }, uXray: env.xray },
    vertexShader: `attribute float aLane; varying vec2 vU; flat varying int vLane;
      void main(){ vU = uv; vLane = int(aLane + .5); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform sampler2D uColor, uFlags; uniform float uXray; varying vec2 vU; flat varying int vLane;
      void main(){
        ivec2 at = ivec2(vLane % ${width}, vLane / ${width});
        vec4 speed = texelFetch(uColor, at, 0), f = texelFetch(uFlags, at, 0); // f: closed, queued, selected, hover
        float px = fwidth(vU.x), soft = 1. - smoothstep(1.2, 4., px);
        vec4 c = vec4(speed.rgb, speed.a * uXray);
        float stripe = mix(.5, step(.5, fract((vU.x + vU.y * 3.5) / 7.)), soft);
        // Standing queue: dark ticks across the lane.
        float tick = mix(.3, step(.62, fract(vU.x / 6.)), soft) * f.g * uXray;
        c.rgb = mix(c.rgb, vec3(.16, .02, .07), tick * .55);
        // Only the approach is hatched. Traffic may use the lane again past the obstruction.
        float shut = f.r * step(-130., vU.x) * step(vU.x, 9.);
        c = mix(c, vec4(mix(vec3(1., .42, .07), vec3(.98, .95, .9), stripe), .9), shut);
        float rim = step(abs(vU.y - .5), .5) * step(.36, abs(vU.y - .5));
        c = mix(c, vec4(1., 1., 1., max(c.a, .28)), f.b * .35);
        c = mix(c, vec4(1., 1., 1., 1.), f.b * rim);
        c = mix(c, vec4(1., 1., 1., max(c.a, .3)), f.a * .4 * (1. - f.b));
        if (c.a < .01) discard;
        gl_FragColor = c;
      }`,
  })
}

/** City ground. The first UV says what it is: paving slabs and furnishing strips carry metres along the avenue,
 * asphalt and paint do not. See `GROUND` in street.ts. */
export const streetMaterial = (env: Env) => patched(env, '#ffffff', true, `
  if (vU.x > 2500.) {
    bool sett = vU.x > 7500.;
    vec2 p = (vU - (sett ? 10000. : 5000.)) / (sett ? vec2(.6, .3) : vec2(1.52)), fw = fwidth(p), cell = floor(p), f = abs(fract(p) - .5);
    float near = 1. - smoothstep(.12, .45, max(fw.x, fw.y));
    vec2 line = smoothstep(.5 - (sett ? .05 : .018) - fw, .5 - fw * .2, f);
    diffuseColor.rgb *= 1. + (h21(cell) - .5) * (sett ? .16 : .07) * near + (vnoise(vW.xz * .22) - .5) * .07;
    diffuseColor.rgb *= 1. - max(line.x, line.y) * (sett ? .26 : .3) * near;
  } else if (vU.x < -2500.) {
    float wide = vnoise(vW.xz * .16) * .6 + vnoise(vW.xz * .7) * .4, grit = vnoise(vW.xz * 9.);
    diffuseColor.rgb *= .9 + wide * .2 + (grit - .5) * .1 * (1. - smoothstep(.05, .3, fwidth(vW.x) + fwidth(vW.z)));
  }
  // Lane paint turns grey in X-Ray, where red means stopped and green means moving.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(.3, .59, .11))), uXray);`)
