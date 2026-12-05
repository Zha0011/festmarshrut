/* HTML labels projected over the WebGL canvas: crisp text, real icons, cheap.
   Overlapping labels are culled by priority every frame. */
import * as THREE from 'three';
import { esc } from '../core/util.js';
import { TYPES } from '../core/model.js';

const icon = (id) => `<svg class="ico" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const V = new THREE.Vector3();

export class LabelLayer {
  constructor(container, onPick) {
    this.el = document.createElement('div');
    this.el.className = 'ml-layer';
    container.appendChild(this.el);
    this.items = new Map();
    this.state = {};
    this.el.addEventListener('click', (e) => {
      const ev = e.target.closest('[data-ev]');
      if (ev) return onPick({ kind: 'event', id: ev.dataset.ev, node: ev.dataset.evnode || null, b: ev.dataset.evb || null });
      const bl = e.target.closest('[data-b]');
      if (bl) return onPick({ kind: 'building', id: bl.dataset.b });
      const l = e.target.closest('[data-node]');
      if (l) onPick({ kind: 'node', id: l.dataset.node });
    });
  }
  html(spec) {
    switch (spec.kind) {
      case 'place': {
        const t = TYPES[spec.type] || TYPES.other;
        return `<span class="ml-ic" style="--c:${t.color}">${icon(t.icon)}</span><span class="ml-t">${esc(spec.text)}</span><span class="ml-n"></span>`;
      }
      case 'gate': return `<span class="ml-ic gate">${icon('flag')}</span><span class="ml-t">${esc(spec.text)}</span>`;
      case 'building': return `<span class="ml-t">${esc(spec.text)}</span>`;
      case 'event': return `<span class="ml-ic" style="--c:${spec.color || '#E0582F'}">${icon(spec.icon || 'star')}</span><span class="ml-t">${esc(spec.text)}</span>${spec.count > 1 ? `<span class="ml-cnt">${spec.count}</span>` : ''}`;
      case 'conn': return `<span class="ml-ic conn">${icon(spec.icon)}</span>`;
      case 'transition': return `${icon(spec.icon)}<span>${esc(spec.text)}</span>`;
      case 'checkpoint': return `<b>${spec.num}</b>`;
      case 'start': case 'finish': return `<span>${esc(spec.text)}</span>`;
      default: return esc(spec.text || '');
    }
  }
  /** replace the set of labels in a named group ('scene' or 'route') */
  set(group, specs) {
    for (const [id, it] of this.items)
      if (it.group === group) {
        it.el.remove();
        this.items.delete(id);
      }
    specs.forEach((s) => {
      const el = document.createElement('div');
      el.className = 'ml ml-' + s.kind;
      if (s.node && (s.kind === 'place' || s.kind === 'gate' || s.kind === 'checkpoint')) el.dataset.node = s.node;
      if (s.done) el.classList.add('done');
      if (s.kind === 'event') { el.dataset.ev = s.ev || ''; if (s.node) el.dataset.evnode = s.node; if (s.cluster) el.dataset.evb = s.b; }
      if (s.kind === 'building' && s.click) el.dataset.b = s.b;
      el.innerHTML = this.html(s);
      this.el.appendChild(el);
      this.items.set(group + ':' + s.id, { spec: s, el, group, w: 0, h: 0, shown: true });
    });
  }
  /** per-node state classes: sel / route number / off / hover / focus */
  setNodeState(map) {
    for (const it of this.items.values()) {
      if (it.spec.kind !== 'place') continue;
      const st = map.get(it.spec.node) || {};
      it.el.classList.toggle('sel', !!st.sel);
      it.el.classList.toggle('inr', st.num != null);
      it.el.classList.toggle('off', !!st.off);
      it.el.classList.toggle('focus', !!st.focus);
      const n = it.el.querySelector('.ml-n');
      if (n) n.textContent = st.num != null ? st.num : '';
    }
  }
  /* Culling is stable: labels visible last frame win ties and need less clearance
     than hidden ones, and a hidden label has to stay clear for a few frames before it
     fades in. Toggling a class (opacity transition) instead of display stops blinking. */
  update(camera, w, h, visibleFn) {
    const placed = [];
    let pending = false;
    const list = [...this.items.values()].sort((a, b) => (b.spec.prio || 0) - (a.spec.prio || 0) || (b.shown ? 1 : 0) - (a.shown ? 1 : 0));
    for (const it of list) {
      const vis = visibleFn(it.spec);
      let show = vis > 0;
      let x = 0, y = 0;
      if (show) {
        const p = it.spec.pos();
        V.set(p.x, p.y, p.z).project(camera);
        if (V.z > 1 || V.z < -1 || V.x < -1.2 || V.x > 1.2 || V.y < -1.2 || V.y > 1.2) show = false;
        x = ((V.x + 1) / 2) * w;
        y = ((1 - V.y) / 2) * h;
      }
      let want = show;
      if (show) {
        if (!it.w) {
          it.w = it.el.offsetWidth || 60;
          it.h = it.el.offsetHeight || 22;
        }
        const r = { l: x - it.w / 2, r: x + it.w / 2, t: y - it.h, b: y };
        const force = it.spec.kind === 'checkpoint' || it.spec.kind === 'start' || it.spec.kind === 'finish' || it.el.classList.contains('focus');
        const px = it.shown ? 0 : 8, py = it.shown ? -2 : 4;
        if (!force && placed.some((q) => r.l < q.r + px && r.r > q.l - px && r.t < q.b + py && r.b > q.t - py)) want = false;
        else placed.push(r);
      }
      /* a newly free label waits ~6 frames before appearing */
      it.wait = want && !it.shown ? (it.wait || 0) + 1 : 0;
      const next = want && (it.shown || it.wait > 6);
      if (want && !next) pending = true;
      if (next !== it.shown) {
        it.el.classList.toggle('ml-hid', !next);
        it.shown = next;
      }
      if (show) {
        it.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
        it.el.style.setProperty('--vis', vis < 1 ? String(vis) : '1');
      } else if (it.shown) {
        it.el.classList.add('ml-hid');
        it.shown = false;
      }
    }
    return pending;
  }
  dispose() {
    this.el.remove();
    this.items.clear();
  }
}
