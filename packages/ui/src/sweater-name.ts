const SUFFIX = /^(?:jr\.?|sr\.?|ii|iii|iv)$/i;

/** What is written on the back of a sweater: the surname, the last word of the name
 * that is not "Jr", "Sr", "II" and the like. */
export const sweaterName = (name: string) => {
  const words = name.trim().split(/\s+/);
  while (words.length > 1 && SUFFIX.test(words.at(-1) ?? "")) words.pop();
  return words.at(-1) ?? "";
};

/** The surname under a sweater or a number; two with one surname get the first letter. */
export const sweaterNameAmong = (name: string, among: Iterable<string>) => {
  const last = sweaterName(name);
  const own = name.trim();
  const shared =
    own !== last &&
    Array.from(among).some(
      (other) => other.trim() !== own && sweaterName(other) === last,
    );
  return shared ? `${own[0]}. ${last}` : last;
};
