/* Sky dome (gradient, stars, moon) and falling snow: both are single draw calls
   whose look is driven by uniforms from the environment preset (env.js). */
import * as THREE from 'three';

export function makeSkyDome(radius) {
  const u = {
    uTop: { value: new THREE.Color('#5e9fd8') },
    uHorizon: { value: new THREE.Color('#dbe9f4') },
    uStars: { value: 0 },
    uMoon: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(0.38, 0.82, 0.42).normalize() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww; // always on the far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop, uHorizon, uMoonDir;
      uniform float uStars, uMoon;
      varying vec3 vDir;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uTop, pow(h, 0.55));
        if (d.y < 0.0) col = uHorizon * 0.96;
        /* stars: sparse hashed cells, fading towards the horizon */
        vec3 cell = floor(d * 260.0);
        float s = step(0.9975, hash(cell)) * smoothstep(0.08, 0.45, d.y) * uStars;
        col += vec3(0.9, 0.93, 1.0) * s * (0.6 + 0.4 * hash(cell + 7.0));
        /* moon with a soft halo */
        float m = dot(d, normalize(uMoonDir));
        col += vec3(0.95, 0.96, 1.0) * smoothstep(0.9992, 0.9996, m) * uMoon;
        col += vec3(0.35, 0.42, 0.6) * pow(max(m, 0.0), 180.0) * 0.5 * uMoon;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), mat);
  dome.frustumCulled = false;
  dome.renderOrder = -100;
  dome.userData.uniforms = u;
  dome.name = 'sky';
  return dome;
}

/** snow particles in a box that follows the camera; animated entirely on the GPU */
export function makeSnowfall(count, size = 140, height = 80) {
  const pos = new Float32Array(count * 3), seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = Math.random() * size;
    pos[i * 3 + 1] = Math.random() * height;
    pos[i * 3 + 2] = Math.random() * size;
    seed[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const u = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uOpacity: { value: 0 },
    uSize: { value: size },
    uHeight: { value: height },
    uScale: { value: 400 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u,
    transparent: true,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime, uSize, uHeight, uScale;
      uniform vec3 uCam;
      attribute float seed;
      varying float vA;
      void main() {
        vec3 p = position;
        p.y = mod(p.y - uTime * (1.1 + seed * 0.9), uHeight);
        p.x += sin(uTime * 0.6 + seed * 40.0 + p.y * 0.15) * 1.2;
        p.z += cos(uTime * 0.5 + seed * 30.0) * 0.8;
        /* wrap the box around the camera */
        vec3 base = uCam - vec3(uSize * 0.5, uHeight * 0.45, uSize * 0.5);
        vec3 w = base + mod(p - base, vec3(uSize, uHeight, uSize));
        vec4 mv = viewMatrix * vec4(w, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        gl_PointSize = clamp(uScale * (0.06 + seed * 0.05) / max(d, 0.5), 1.0, 9.0);
        vA = smoothstep(0.6, 3.0, d) * (1.0 - smoothstep(uSize * 0.35, uSize * 0.5, d)); // no flakes in the lens, fade at the box edge
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vA;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float a = smoothstep(0.5, 0.15, length(c)) * vA * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(1.0, 1.0, 1.0, a * 0.9);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 20;
  pts.userData.uniforms = u;
  pts.name = 'snowfall';
  return pts;
}

/** context buildings: snow on flat roofs and lit windows at night, via a small shader patch */
export function patchCityMaterial(mat) {
  const u = { uSnow: { value: 0 }, uNight: { value: 0 } };
  mat.userData.uniforms = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uSnow;\nvarying float vWall;\nvarying vec3 vWP;')
      .replace('#include <color_vertex>', `#include <color_vertex>
        vWall = 1.0 - step(0.5, normal.y);
        #ifdef USE_COLOR
          vColor.rgb = mix(vColor.rgb, vec3(0.93, 0.95, 0.99), uSnow * (1.0 - vWall));
        #endif`)
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying float vWall;\nvarying vec3 vWP;\nfloat whash(vec2 p){return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453);}')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uNight > 0.0 && vWall > 0.5 && vWP.y > 1.2) {
          vec2 cellId = vec2(floor((vWP.x + vWP.z) / 2.8), floor(vWP.y / 3.3));
          vec2 f = vec2(fract((vWP.x + vWP.z) / 2.8), fract(vWP.y / 3.3));
          /* a window with a frame and a central mullion; ~55 % of rooms lit, each its own
             brightness and a warm (lamp) or cool (screen) tint, dimmer towards the top */
          float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.32, f.y) * step(f.y, 0.82);
          win *= 1.0 - step(0.475, f.x) * step(f.x, 0.525);
          float h1 = whash(cellId), h2 = whash(cellId + 17.3);
          float lit = step(0.45, h1) * (0.45 + 0.55 * h2);
          vec3 tint = mix(vec3(1.0, 0.72, 0.4), vec3(0.75, 0.85, 1.0), step(0.82, h2));
          float shade = 0.7 + 0.3 * (1.0 - (f.y - 0.32) / 0.5);
          totalEmissiveRadiance += tint * win * lit * shade * uNight * 0.75;
        }`);
  };
  mat.customProgramCacheKey = () => 'city-env';
  return mat;
}
