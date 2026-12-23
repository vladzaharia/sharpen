/** Six hard stripes for what is sewn on a sweater. They have no colour of their
 * own: a special theme names the stops and fills a number or a rib with them. */
export const SIX_STOPS = Array.from({ length: 12 }, (_, i) => ({
  offset: (Math.ceil(i / 2) / 6).toFixed(4),
  className: `th-stop-${Math.floor(i / 2) + 1}`,
}));
