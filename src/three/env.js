/* Environment presets of the district (time of day / weather).

   A preset is plain data; MapView.setEnvironment() interpolates from the current
   look to the target preset over ~1.2 s, without rebuilding the scene. Adding a new
   preset (e.g. "sunset", "rain") means adding one object here.

   Fields
     sky      top / horizon colours of the sky dome, stars 0..1, moon 0..1
     fog      colour, near / far as multiples of the map width
     sun      direction (towards the light), colour, intensity
     hemi     sky / ground colour and intensity of the ambient light
     exposure tone-mapping exposure, envI reflections intensity
     snow     0..1 how white snow-capable materials get (ground, roofs, trees)
     snowfall 0..1 falling snow particles
     night    0..1 streetlights, lit windows, the sphere's LED belts */
import { Color } from 'three';

export const PRESETS = {
  day: {
    label: 'День', icon: 'sun',
    sky: { top: '#5e9fd8', horizon: '#dbe9f4', stars: 0, moon: 0 },
    fog: { color: '#dde8f0', near: 1.3, far: 4.2 },
    sun: { dir: [-0.42, 0.74, -0.52], color: '#fff3df', i: 2.4 },
    hemi: { sky: '#ffffff', ground: '#b7a98f', i: 1.15 },
    exposure: 1.1, envI: 0.65,
    snow: 0, snowfall: 0, night: 0,
  },
  night: {
    label: 'Зимняя ночь', icon: 'snow',
    /* tuned on screenshots: dark blue, never black; snow stays readable but cool */
    sky: { top: '#081229', horizon: '#2a4170', stars: 1, moon: 1 },
    fog: { color: '#22345a', near: 0.42, far: 2.2 },
    sun: { dir: [0.38, 0.82, 0.42], color: '#9fb6f0', i: 0.26 },
    hemi: { sky: '#3f5590', ground: '#161d33', i: 0.34 },
    exposure: 0.9, envI: 0.12,
    snow: 1, snowfall: 1, night: 1,
  },
};
export const DEFAULT_ENV = 'day';

const C1 = new Color(), C2 = new Color();
const mixHex = (a, b, t) => '#' + C1.set(a).lerp(C2.set(b), t).getHexString();
const mix = (a, b, t) => a + (b - a) * t;

/** interpolates every numeric and colour field of two presets (t = 0 → a, 1 → b) */
export function mixPreset(a, b, t) {
  const out = {};
  for (const k of Object.keys(b)) {
    const va = a[k], vb = b[k];
    if (typeof vb === 'number') out[k] = mix(va ?? vb, vb, t);
    else if (typeof vb === 'string') out[k] = /^#[0-9a-f]{6}$/i.test(vb) && /^#[0-9a-f]{6}$/i.test(va || '') ? mixHex(va, vb, t) : t < 0.5 && va != null ? va : vb;
    else if (Array.isArray(vb)) out[k] = vb.map((x, i) => mix(va?.[i] ?? x, x, t));
    else if (vb && typeof vb === 'object') out[k] = mixPreset(va || vb, vb, t);
  }
  return out;
}

/** a valid preset name (falls back to the default) */
export const envName = (n) => (PRESETS[n] ? n : DEFAULT_ENV);
