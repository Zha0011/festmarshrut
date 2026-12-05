/* A route of several legs (a plan: start → stop 1 → stop 2 …) as one node chain, with the index
   where each stop is reached — the walk compass uses it to point at the next stop, not the last. */
export function routeStops(legs) {
  const nodes = [], stops = [];
  legs.forEach((l, k) => {
    nodes.push(...(k ? l.nodes.slice(1) : l.nodes));
    stops.push({ i: nodes.length - 1, id: l.to, n: k + 1, ...(l.exit ? { exit: true } : {}), ...(l.title ? { title: l.title } : {}) });
  });
  return { nodes, stops };
}
