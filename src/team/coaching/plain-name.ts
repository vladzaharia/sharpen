/** A name as it is typed back: without marks nobody can type, and without doubled spaces. */
export const plainName = (name: string) =>
  name
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
