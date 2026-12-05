/* Render quality: a device tier picked once at start, and a dynamic resolution
   controller that only lowers the pixel ratio when frames are actually slow.

   • tier 'low'    — phones/tablets, ≤4 cores, ≤4 GB, software GL: no shadows, 1200 flakes
   • tier 'medium' — integrated GPUs on mid machines: 1024 shadow map, 2000 flakes
   • tier 'high'   — everything else: 2048 shadow map, 3000 flakes
   The controller watches the real frame interval while the scene animates
   continuously (walking, falling snow) and steps the pixel ratio down a notch when
   the average stays above ~20 ms (under ~50 fps); it steps back up after a few
   seconds of headroom. Hysteresis + cooldown avoid oscillating. */

export function detectTier(renderer) {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const small = typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < 700;
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 8;
  const mem = (typeof navigator !== 'undefined' && navigator.deviceMemory) || 8;
  let gpu = '';
  try {
    const gl = renderer?.getContext?.();
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    gpu = (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER)) || '';
  } catch { /* the GPU string is optional */ }
  return tierOf({ coarse, small, cores, mem, gpu });
}

/** pure: tier from device facts (unit-tested) */
export function tierOf({ coarse = false, small = false, cores = 8, mem = 8, gpu = '' } = {}) {
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (coarse || small || cores <= 4 || mem <= 4) return 'low';
  if (/intel|mali|adreno|powervr/i.test(gpu) && cores <= 8) return 'medium';
  return 'high';
}

export const TIER = {
  low: { shadows: false, shadowMap: 1024, snow: 1200, maxDpr: 1.25 },
  medium: { shadows: true, shadowMap: 1024, snow: 2000, maxDpr: 1.5 },
  high: { shadows: true, shadowMap: 2048, snow: 3000, maxDpr: 2 },
};

/** dynamic pixel ratio: feed it frame intervals (ms), it answers with a new ratio or null */
export class DynamicResolution {
  /** budget: the target frame interval in ms (16.7 = 60 fps, 31.25 for the capped lite loop) */
  constructor(max, min = 1, budget = 16.7) {
    this.max = max;
    this.budget = budget;
    this.min = Math.min(min, max);
    this.dpr = max;
    this.need = 4; // windows of headroom before trying a higher ratio (doubles after a failed try)
    this.sinceUp = 99;
    this.reset();
  }
  reset() {
    this.sum = 0;
    this.n = 0;
    this.good = 0;
    this.cool = 0;
  }
  /** @returns {number|null} the new pixel ratio when it should change */
  sample(ms) {
    if (!(ms > 0) || ms > 250) return null; // tab switches, breakpoints
    this.sum += ms;
    this.n++;
    if (this.cool > 0) this.cool--;
    if (this.n < 45) return null;
    const avg = this.sum / this.n;
    this.sum = 0;
    this.n = 0;
    this.sinceUp++;
    if (this.cool > 0) return null;
    if (avg > this.budget * 1.2 && this.dpr > this.min) {
      if (this.sinceUp <= 3) this.need = Math.min(32, this.need * 2); // the last step up did not hold
      this.dpr = Math.max(this.min, Math.round((this.dpr - 0.25) * 4) / 4);
      this.good = 0;
      this.cool = 90;
      return this.dpr;
    }
    /* at vsync the interval cannot drop below the budget: "on budget" counts as headroom */
    if (avg < this.budget * 1.05 && this.dpr < this.max) {
      if (++this.good >= this.need) {
        this.dpr = Math.min(this.max, this.dpr + 0.25);
        this.sinceUp = 0;
        this.good = 0;
        this.cool = 90;
        return this.dpr;
      }
    } else this.good = 0;
    return null;
  }
}
