/* Legacy links → the district map.

   The old «festival with its own map» screens (discover, calendar, planner, the
   standalone 3D event page) are archived: visitors are sent to the homepage or the
   district map, organizers keep them for preview (and reach them from #archive).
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
  if (isOrg) return null;
  if (h === 'events' || h === 'calendar' || h === 'archive') return '#';
  if (/^(?:ev|event)-[\w-]+(?:\/(?:walk|3d))?$/.test(h)) return '#explore';
  return null;
}
