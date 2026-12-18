import { contrastingInk } from "../../packages/ui/src/palette.ts";
import type { IconColors, IconPack } from "./app-icons.ts";
import type { Product } from "./app-names.ts";
import { type Marks, move, type Shape } from "./icon-layers.ts";
import { mix } from "./team-theme.ts";

export function primaryArt(
  app: Product,
  paths: Marks,
  paint: IconColors,
  pack: IconPack,
) {
  const { background, ink, accent } = paint;
  const layers: Shape[] = [];
  const add = (fill: string, d: string, clip?: string) => {
    layers.push({ fill, d, clip });
  };
  const body = paths
    .filter((p) => !p.accent)
    .map((p) => p.d)
    .join(" ");
  const detail = paths
    .filter((p) => p.accent)
    .map((p) => p.d)
    .join(" ");
  const line = body + detail;
  const light = contrastingInk(background) === "#000";
  const shadow = light
    ? mix(background, accent, 0.23)
    : mix(background, "#000000", 0.6);
  const white = light ? mix(ink, background, 0.16) : "#ffffff";
  let stage = 0;
  if (pack === "clean") {
    for (const p of paths) add(p.accent ? accent : ink, p.d);
  } else if (pack === "enamel") {
    // The enamel catches light along one shoulder. The shallow lip and
    // curved reflection stay inside the original silhouette at small sizes.
    add(mix(background, ink, 0.042), "M-8 -8H24V-3Q6 -4 -8 13Z");
    add(mix(background, accent, 0.1), "M-8 17Q8 18 24 4V24H-8Z");
    add(mix(background, accent, 0.072), "M-8 23Q14 21 24 7V24H-8Z");
    stage = layers.length;
    add(shadow, move(line, 0.21, 0.73));
    const crest =
      app === "gameday" ? "M-2 6Q6 9 17 .47V18H-2Z" : "M-1 7Q6 10 17 2V17H-1Z";
    for (const [path, fill, shine] of [
      [body, ink, white],
      [detail, accent, mix(accent, "#ffffff", 0.56)],
    ] as const) {
      add(
        mix(fill, accent === fill ? background : accent, 0.43),
        move(path, 0.11, 0.46),
      );
      add(shine, path);
      add(fill, move(path, 0.09, 0.18), path);
      add(
        fill === ink ? mix(ink, accent, 0.105) : mix(accent, background, 0.08),
        crest,
        path,
      );
    }
    add(mix(ink, accent, 0.21), "M-1 10Q9 13 17 6V17H-1Z", body);
    add(mix(accent, "#ffffff", 0.15), "M-1 10Q9 14 18 4V-1H-1Z", detail);
    add(
      mix(accent, "#ffffff", 0.48),
      app === "gameday"
        ? "M9.5 4Q10 5.75 17 4V3.5H9.5Z"
        : "M0 11H8Q6.5 12.58 2 12.37H0Z",
      detail,
    );
  } else {
    // A pair of diagonal cuts and brushed facets distinguish Cut Steel.
    add(mix(background, ink, 0.043), "M-8 -8H24V-7L-8 10Z");
    add(mix(background, accent, 0.062), "M-8 17L17 -8H24L-8 24Z");
    add(mix(background, accent, 0.125), "M-8 22L22 -8H23L-8 23Z");
    add(mix(background, accent, 0.09), "M-8 24L24 -8V-7.68L-7.68 24Z");
    stage = layers.length;
    add(shadow, move(line, 0.29, 0.58));
    add(mix(ink, background, 0.34), move(body, 0.13, 0.32));
    add(white, body);
    add(ink, move(body, 0.12, 0.18), body);
    add(mix(ink, background, 0.115), "M-1 10L16 1V17H-1Z", body);
    add(mix(ink, background, 0.055), "M-1 12.88L16 3.87V17H-1Z", body);
    add(white, "M-1 14L12 -.1H14.8L2.3 14Z", body);
    add(mix(ink, accent, 0.16), "M0 11.92Q8 12 16 6.59V8Q10 13 0 13.31Z", body);
    add(mix(accent, background, 0.32), move(detail, 0.13, 0.32));
    add(mix(ink, accent, 0.36), detail);
    add(accent, move(detail, 0.11, 0.19), detail);
    add(mix(background, accent, 0.91), "M-1 16L16 5V17H-1Z", detail);
    add(mix(accent, ink, 0.31), "M1 17L15 -.5H17L3.5 17Z", detail);
  }
  return { background, layers, stage };
}
