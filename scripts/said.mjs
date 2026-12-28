// @ts-check
/**
 * A sentence as a page or as a notice says it: a notice ends without the period.
 * `whole` asks for an element that says nothing else, as `exact` does.
 * Anything but a sentence with its period is looked for as it is.
 * @param {string | RegExp} sentence @param {boolean} [whole]
 */
export function asSaid(sentence, whole = false) {
  if (typeof sentence !== "string" || !/[^.]\.$/.test(sentence))
    return sentence;
  const words = sentence
    .replace(/\.$/, "")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    // Pages write the curly apostrophe; a sentence here may have either.
    .replace(/['’]/g, "['’]")
    // The page's text is compared with plain spaces, a clock time is written with a fixed one.
    .replace(/\s+/g, "\\s+");
  return whole
    ? new RegExp(`^${words}\\.?$`)
    : new RegExp(`${words}(\\.|$)`, "i");
}
