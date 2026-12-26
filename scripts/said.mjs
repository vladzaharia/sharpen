// @ts-check
/**
 * A sentence as a page or as a notice says it: a notice ends without the period.
 * `whole` asks for an element that says nothing else, as `exact` does.
 * @param {string} sentence @param {boolean} [whole]
 */
export function asSaid(sentence, whole = false) {
  const words = sentence
    .replace(/\.$/, "")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return whole
    ? new RegExp(`^${words}\\.?$`)
    : new RegExp(`^${words}$|${words}\\.`, "i");
}
