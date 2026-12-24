/** What is written on the back of a sweater: the surname, the last word of the name. */
export const sweaterName = (name: string) =>
  name.trim().split(/\s+/).at(-1) ?? "";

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
