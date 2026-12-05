/* Persistence. Keys are unchanged from v1, so accounts, events and saved routes
   created with the previous single-file version keep working. */

export const K = {
  users: 'festroute-users',
  sess: 'festroute-session',
  events: 'festroute-events',
  guest: 'festroute-guest',
  theme: 'festroute-theme',
  stats: 'festroute-stats',
  prefs: 'festroute-prefs',
};

export const LS = {
  get(k, d) {
    try {
      const v = JSON.parse(localStorage.getItem(k));
      return v ?? d;
    } catch (e) {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    } catch (e) {
      return false;
    }
  },
  del(k) {
    try {
      localStorage.removeItem(k);
    } catch (e) {
      /* ignore */
    }
  },
};

/* ---------- accounts & session ---------- */
export const DEFP = { age: 30, h: 170, w: 70, mob: 'free', stepFree: false, rest: false, limit: 180, mode: 'fast' };

export const auth = {
  users: LS.get(K.users, {}),
  sess: LS.get(K.sess, null),
  reload() {
    this.users = LS.get(K.users, {});
    this.sess = LS.get(K.sess, null);
  },
  me() {
    return this.sess && this.sess.uid ? this.users[this.sess.uid] || null : null;
  },
  isOrg() {
    const u = this.me();
    return !!(u && u.type === 'organizer');
  },
  saveUsers() {
    if (!LS.set(K.users, this.users)) throw { code: 'quota' };
  },
  setSession(s) {
    this.sess = s;
    if (s) LS.set(K.sess, s);
    else LS.del(K.sess);
  },
  findByEmail(em) {
    return Object.values(this.users).find((u) => u.email === em);
  },
};

/** The visitor's profile + saved plans: in the account for registered users, in a guest record otherwise. */
export function getStore() {
  const u = auth.me();
  if (u) {
    u.profile = Object.assign({}, DEFP, u.profile || {});
    u.plans = u.plans || {};
    return {
      p: u.profile,
      plans: u.plans,
      user: true,
      save() {
        try {
          auth.saveUsers();
        } catch (e) {
          /* quota */
        }
      },
    };
  }
  const g = LS.get(K.guest, {});
  g.profile = Object.assign({}, DEFP, g.profile || {});
  g.plans = g.plans || {};
  return { p: g.profile, plans: g.plans, user: false, save() { LS.set(K.guest, g); } };
}

/* ---------- passwords: PBKDF2-SHA256 with salt; the plain password is never stored ---------- */
const enc = new TextEncoder();
export const randHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');
export async function hashPw(pw, salt) {
  if (!window.crypto || !crypto.subtle) throw { code: 'nocrypto' };
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 120000, hash: 'SHA-256' }, k, 256);
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/* ---------- stats (views / walks per event on this device) ---------- */
export function bump(id, f) {
  const s = LS.get(K.stats, {});
  s[id] = s[id] || { v: 0, w: 0 };
  s[id][f] = (s[id][f] || 0) + 1;
  LS.set(K.stats, s);
}
export const stats = () => LS.get(K.stats, {});

/* ---------- UI prefs (3D quality, camera, etc.) ---------- */
export const prefs = {
  get(k, d) {
    const p = LS.get(K.prefs, {});
    return p[k] ?? d;
  },
  set(k, v) {
    const p = LS.get(K.prefs, {});
    p[k] = v;
    LS.set(K.prefs, p);
  },
};

/* one-time migration from the very first prototype key */
(() => {
  const old = LS.get('festroute2', null);
  if (old && old.p && !localStorage.getItem(K.guest)) LS.set(K.guest, { profile: old.p, plans: {} });
})();
