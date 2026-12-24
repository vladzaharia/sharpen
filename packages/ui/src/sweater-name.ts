/** What is written on the back of a sweater: the surname, the last word of the name. */
export const sweaterName = (name: string) =>
  name.trim().split(/\s+/).at(-1) ?? "";
