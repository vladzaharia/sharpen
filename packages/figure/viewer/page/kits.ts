// Ready kits, and new ones by chance that still go together.
import { type Kit, kitFrom, type Pattern } from "../../src";
import { light } from "../../src/kit";

export const PATTERNS: { value: Pattern; name: string }[] = [
  { value: "plain", name: "Plain" },
  { value: "stripes", name: "Stripes" },
  { value: "yoke", name: "Yoke" },
  { value: "bands", name: "Bands" },
  { value: "blade", name: "Blade" },
];

const apart = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
/** A number has to be read from the stands: the second color if it can be, else light or dark. */
export function dressed(kit: Pick<Kit, "main" | "second" | "third" | "pattern"> & { gear?: Kit["gear"]; skin?: string }): Kit {
  const ink = apart(kit.main, kit.second) > 3 ? kit.second : light(kit.main) > 0.25 ? "#14171b" : "#f4f6f7";
  return { ...kit, ink, edge: apart(ink, kit.third) > 1.6 && apart(kit.main, kit.third) > 1.2 ? kit.third : undefined };
}

const DARK = "#15171a";
export const KITS: { name: string; kit: Kit; number: number; back: string; crest: string; letter?: "C" | "A" }[] = [
  { name: "Light blue", number: 72, back: "Shoresy", crest: "SB", letter: "C", kit: { ...kitFrom("#6fb3dd", "plain"), gear: { pants: DARK, helmet: DARK, sock: "#6fb3dd", glove: DARK } } },
  { name: "Purple", number: 7, back: "Hanson", crest: "CH", kit: { ...kitFrom("#5b4a9b", "plain"), gear: { pants: DARK, helmet: DARK, glove: DARK } } },
  { name: "Harbour", number: 96, back: "Banks", crest: "MD", letter: "C", kit: dressed({ main: "#0f3d3e", second: "#f2efe6", third: "#d98324", pattern: "stripes", gear: { helmet: "#f2efe6", pants: "#0b2a2b", glove: "#0b2a2b" } }) },
  { name: "Ember", number: 9, back: "Dunlop", crest: "CC", letter: "A", kit: dressed({ main: "#b3202c", second: "#f5f1e8", third: "#1a1c20", pattern: "bands", gear: { helmet: "#1a1c20", pants: "#1a1c20", glove: "#8f1822" } }) },
  { name: "Frost", number: 17, back: "Bombay", crest: "HK", kit: dressed({ main: "#f3f5f4", second: "#14315c", third: "#c9202e", pattern: "yoke", gear: { helmet: "#f3f5f4", pants: "#14315c", glove: "#14315c" } }) },
  { name: "Night", number: 21, back: "Reed", crest: "RH", kit: dressed({ main: "#14171c", second: "#e8b83a", third: "#f1f3f3", pattern: "blade", gear: { helmet: "#14171c", pants: "#14171c", glove: "#e8b83a" } }) },
];

const hsl = (h: number, s: number, l: number) => {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};
const NAMES = ["Shoresy", "Hanson", "Banks", "Dunlop", "Bombay", "Reed", "Conway", "Braden", "Goldberg", "Killer", "Letterkenny", "Gretzky"];
const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)] as T;
export function chance(): { kit: Kit; number: number; back: string } {
  const hue = Math.random() * 360;
  const deep = Math.random();
  const main = hsl(hue, 0.45 + Math.random() * 0.4, deep < 0.6 ? 0.2 + Math.random() * 0.2 : 0.55 + Math.random() * 0.2);
  const second = light(main) > 0.3 ? pick([DARK, "#14243f", "#f6f4ee"]) : pick(["#f6f4ee", "#f1c33c", "#c8d3da"]);
  const third = pick([hsl((hue + 180) % 360, 0.6, 0.5), "#c9202e", "#f1c33c", "#f3f5f4", DARK]);
  const gear = pick([DARK, light(main) < 0.2 ? main : "#1c2430", "#f3f5f4"]);
  return {
    kit: dressed({ main, second, third, pattern: pick(PATTERNS).value, gear: { helmet: gear, pants: gear === "#f3f5f4" ? DARK : gear, glove: pick([DARK, gear, main]) } }),
    number: 2 + Math.floor(Math.random() * 97),
    back: pick(NAMES),
  };
}
