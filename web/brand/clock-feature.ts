/** The default stroke and six other OpenType sets share the same metrics. */
export function clockFeature(sample: number) {
  const set = Math.floor(sample * 7);
  return set === 0 ? "normal" : `"ss0${set}"`;
}
