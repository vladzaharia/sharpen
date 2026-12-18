export type Shape = { fill: string; d: string; clip?: string };
export type Marks = readonly { accent: boolean; d: string }[];
export const round = (n: number) => Number(n.toFixed(3));
export function move(d: string, x: number, y: number, scale = 1) {
  // Keep relative control points relative and leave the three arc flags alone.
  return d.replace(/([a-z])([^a-z]*)/gi, (_, command: string, args: string) => {
    const kind = command.toUpperCase();
    const values = args.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
    return (
      command +
      values
        .map((n, i) => {
          const axis = kind === "A" ? (i % 7) - 5 : kind === "V" ? 1 : i % 2;
          if (axis >= -3 && axis < 0) return n;
          const offset = command !== kind || axis < 0 ? 0 : axis === 0 ? x : y;
          return round(Number(n) * scale + offset);
        })
        .join(" ")
    );
  });
}

export function imageLayers(
  { background, layers }: { background?: string; layers: readonly Shape[] },
  rounded = true,
  title?: string,
) {
  const definitions = layers
    .map(({ clip }, i) =>
      clip
        ? `<clipPath id="l${i}"><path clip-rule="evenodd" d="${clip}"/></clipPath>`
        : "",
    )
    .join("");
  const art = layers
    .map(
      ({ fill, d, clip }, i) =>
        `<path fill="${fill}" d="${d}"${clip ? ` clip-path="url(#l${i})"` : ""}/>`,
    )
    .join("");
  const frame = rounded
    ? '<clipPath id="tile"><rect width="24" height="24" rx="5"/></clipPath>'
    : "";
  const name = title
    ? `<title>${title.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</title>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 24 24">${name}<defs>${frame}${definitions}</defs><g${rounded ? ' clip-path="url(#tile)"' : ""}>${background ? `<rect width="24" height="24" fill="${background}"/>` : ""}<g fill-rule="evenodd" transform="translate(4 4)">${art}</g></g></svg>`;
}
