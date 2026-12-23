import type { CSSProperties } from "react";
import { type SweaterKit, sweaterKit } from "../../../packages/ui/src/ice";
import { contrastingInk, mix } from "../../../packages/ui/src/palette";
import { EDITIONS } from "../../../src/core/editions";
import { teamSweater } from "../../shell/account/words";
import type { ProductTheme } from "../../theme";

type Jersey = Parameters<typeof teamSweater>[0];
type Choice = ProductTheme["choice"];

/** What the sweater hangs on is black in every theme, and so is the foot of the page. */
const RACK = { "--black": "#000", "--low": "#20282d", "--soft": "#b9c3c9" };

/** Without a team there is nobody's color: dark cloth, sewn in white. */
const BLANK = {
  "--cloth": "#1c2226",
  "--yoke": "#0c0f11",
  "--pipe": "#f3f7f8",
  "--rib": "#7c8a93",
  "--num": "#f3f7f8",
  "--rim": "#0c0f11",
  "--thread-ink": "#f3f7f8",
  "--plate-ink": "#fff",
};
const LIME = {
  ...BLANK,
  "--cloth": "#1b2023",
  "--yoke": "#000",
  "--pipe": "#c9fa3d",
  "--rib": "#c9fa3d",
  "--rim": "#000",
};

/** The stripes of the Pride sweater: one to each app, and two thin ones under them. */
const PRIDE = {
  "--pride-1": "#ff455b",
  "--pride-2": "#ff9423",
  "--pride-3": "#ffe033",
  "--pride-4": "#31e278",
  "--pride-5": "#46a0ff",
  "--pride-6": "#bc81ff",
};

const sewn = (kit: SweaterKit) => ({
  "--cloth": kit.body,
  "--yoke": kit.yoke,
  "--pipe": kit.stripe,
  "--rib": kit.stripe,
  "--num": kit.number,
  "--rim": kit.rim,
  "--thread-ink": contrastingInk(kit.body),
  "--plate-ink": contrastingInk(kit.yoke),
});
const stripes = (kit: SweaterKit) => ({
  "--team": kit.stripe,
  "--team-ink": contrastingInk(kit.stripe),
  "--two": kit.line,
  "--two-ink": contrastingInk(kit.line),
  "--deep": kit.body,
  "--deep-ink": contrastingInk(kit.body),
});

/** The sweater of the person's team in the theme they chose, and what its stripes are cut from. */
export function backKit(
  choice: Choice,
  jersey: Jersey,
): { look: string; style: CSSProperties } {
  const colors = teamSweater(jersey);
  const home = colors.primary ? sweaterKit(colors) : undefined;
  const { look, style } = dressed(choice, jersey, home);
  return { look, style: { ...RACK, ...style } as CSSProperties };
}

function dressed(choice: Choice, jersey: Jersey, home?: SweaterKit) {
  if (choice === "lime") return { look: "lime", style: LIME };
  if (choice in EDITIONS) {
    const id = choice as keyof typeof EDITIONS;
    const edition = EDITIONS[id];
    const yoke = mix(edition.background, "#000000", 0.52);
    return {
      look: id === "pride" ? "pride" : "edition",
      style: {
        "--cloth": `var(--th-cloth, ${edition.background})`,
        "--yoke": `var(--th-yoke, ${yoke})`,
        "--pipe": `var(--th-pipe, ${edition.primary})`,
        "--rib": `var(--th-rib, ${edition.accent})`,
        "--num": `var(--th-num, ${edition.ink})`,
        "--rim": `var(--th-num-rim, ${yoke})`,
        "--thread-ink": `var(--th-cloth-ink, ${edition.ink})`,
        "--plate-ink": `var(--th-plate-ink, ${contrastingInk(yoke)})`,
        "--team": edition.primary,
        "--team-ink": contrastingInk(edition.primary),
        "--two": edition.accent,
        "--two-ink": contrastingInk(edition.accent),
        ...(id === "pride" ? PRIDE : {}),
      },
    };
  }
  if (!home) return { look: "app", style: BLANK };
  if (choice === "team-light") {
    const away = teamSweater(jersey, true);
    const light = sweaterKit(
      jersey?.jerseyColors
        ? away
        : { primary: "#eef3f5", secondary: home.body },
    );
    return {
      look: "light",
      style: { ...sewn(light), ...stripes(home), "--rib": home.stripe },
    };
  }
  const look =
    choice === "team" ? "team" : choice === "team-dark" ? "dark" : "app";
  return { look, style: { ...sewn(home), ...stripes(home) } };
}
