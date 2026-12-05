/* Old-style links.

   Events that live on the district map always open there. The W&D festival screens
   (festival list, calendar, planner with its own map and 3D) are open to everyone;
   #archive is the festival list.
   Pure function, unit-tested in tests/routes.test.js.

   @param hash     decoded location.hash without '#'
   @param isOrg    signed in as an organizer
   @param district ids of events that live on the district map
   @returns the hash to replace the location with, or null to route normally */
export function resolveLegacy(hash, isOrg, district = []) {
  const h = String(hash || '');
  const inDistrict = (id) => district.includes(id);
  let m;
  /* district events opened through an old-style link always go to the map */
  if ((m = /^(?:ev|event)-([\w-]+?)(?:\/(?:walk|3d))?$/.exec(h)) && inDistrict(m[1])) return '#explore/ev-' + m[1];
  /* the W&D festival screens (list, calendar, planner with its own map and 3D) are open to everyone */
  if (h === 'archive' && !isOrg) return '#events';
  return null;
}
