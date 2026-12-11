// The custom emoji symbols and keyline filters shared by the marketing page and the guides.

/** The `<symbol>` for emoji `name` from its source `s`: an SVG, or an `<svg><image>` wrapper around a PNG. */
export function symbol(name, s) {
  if (s.startsWith("<svg><image "))
    return `<symbol id="e-${name}" viewBox="0 0 64 64">${s.slice(5, -6)}</symbol>`;
  const radius = /<feMorphology[^>]*radius="([\d.]+)"/.exec(s)?.[1];
  const filter = radius === "3.5" ? "k35" : "k";
  s = s
    .replace(/^[\s\S]*?<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<defs><filter id="k"[\s\S]*?<\/filter><\/defs>/, "");
  if (s.includes("<filter")) throw new Error(`Unexpected filter in ${name}`);
  s = s
    .replace(/url\(#k\)/g, `url(#${filter})`)
    .replace(/id="([^"]+)"/g, (_, id) => `id="${name}-${id}"`)
    .replace(/url\(#(?!k\)|k35\))([^)]+)\)/g, (_, id) => `url(#${name}-${id})`);
  return `<symbol id="e-${name}" viewBox="0 0 64 64">${s}</symbol>`;
}

const keyline = (id, r) =>
  `<filter id="${id}" filterUnits="userSpaceOnUse" x="-6" y="-6" width="76" height="76"><feMorphology in="SourceAlpha" operator="dilate" radius="${r}" result="d"/><feFlood flood-color="#0F161C"/><feComposite in2="d" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;

/** The keyline filters and one symbol per emoji in `names`, read through `source(name)`. */
export function emojiDefs(names, source) {
  return (
    keyline("k", 2.5) +
    keyline("k35", 3.5) +
    [...names]
      .sort()
      .map((name) => symbol(name, source(name)))
      .join("")
  );
}
