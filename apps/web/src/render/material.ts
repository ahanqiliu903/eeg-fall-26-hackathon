import { MeshLambertMaterial, ShaderMaterial, type DataTexture } from 'three'

/** Per-viewport uniforms shared by the materials below. */
export interface Env { night: { value: number }; xray: { value: number }; time: { value: number } }
export const newEnv = (): Env => ({ night: { value: 0 }, xray: { value: 0 }, time: { value: 0 } })

const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }`

function patched(env: Env, color: string, vertexColors: boolean, diffuse: string, emissive = '') {
  const m = new MeshLambertMaterial({ color, vertexColors })
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uNight: env.night, uXray: env.xray, uTime: env.time })
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec2 vU;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.)).xyz; vU = uv;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec2 vU; uniform float uNight, uXray, uTime;${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${diffuse}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${emissive}`)
  }
  // Every patch shares one callback source, which is what three.js keys programs by.
  m.customProgramCacheKey = () => diffuse + emissive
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
