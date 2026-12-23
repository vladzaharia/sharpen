/** The names a browser keeps for Sharpen's own secure cookies. */
const PROTECTED = /^__(?:Secure|Host)-sharpen/;
/** The names the accounts library reads and writes itself. */
const LIBRARY = "__Secure-sharpen.";

/** The space a Cookie header may hold around a name or a value: ASCII space and tab, nothing else. */
const strip = (value: string) => value.replace(/^[ \t]+|[ \t]+$/g, "");

interface Pair {
  name: string;
  value: string;
}

function pairs(header: string | null): Pair[] {
  return (header ?? "").split(";").flatMap((part) => {
    const at = part.indexOf("=");
    return at < 0
      ? []
      : [{ name: strip(part.slice(0, at)), value: strip(part.slice(at + 1)) }];
  });
}

/** A name other code could read as another one, because JavaScript trims more than ASCII space and tab. */
const isInexact = (name: string) => name.trim() !== name;

/** Every value a Cookie header gives this name. `exact` is false when any copy spells the name another way, and such a request is treated as naming the cookie twice. */
export function cookieCopies(
  header: string | null,
  name: string,
): { values: string[]; exact: boolean } {
  const found = pairs(header).filter((pair) => pair.name.trim() === name);
  return {
    values: found.map((pair) => pair.value),
    exact: found.every((pair) => pair.name === name),
  };
}

/** The value of a cookie named exactly once, or undefined. */
export function onlyCookie(
  header: string | null,
  name: string,
): string | undefined {
  const { values, exact } = cookieCopies(header, name);
  return exact && values.length === 1 ? values[0] : undefined;
}

/** The library's own cookies that are named exactly once, as the Cookie header to give it. */
export function libraryCookies(header: string | null): string {
  return pairs(header)
    .filter(
      ({ name }) =>
        name.startsWith(LIBRARY) && onlyCookie(header, name) !== undefined,
    )
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
}

/** The inexact spellings of Sharpen's own cookies in a header, so they can be cleared. */
export function inexactNames(header: string | null): string[] {
  return [
    ...new Set(
      pairs(header)
        .map((pair) => pair.name)
        .filter((name) => isInexact(name) && PROTECTED.test(name.trim())),
    ),
  ];
}
