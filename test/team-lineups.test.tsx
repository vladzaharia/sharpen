import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { TeamLineups } from "../web/apps/office/team-lineups";
import type { TeamData } from "../web/apps/office/team-data";

/** Each select, as its label and what choosing a value does. */
const selects = new Map<string, (value: string) => void>();
vi.mock("../web/ui", async (original) => ({
  ...(await original<typeof import("../web/ui")>()),
  SelectField: (props: {
    label: string;
    onValueChange: (value: string) => void;
  }) => {
    selects.set(props.label, props.onValueChange);
    return null;
  },
  Switch: () => null,
}));
vi.mock("../web/team/lineup-options", () => ({ LineupOptions: () => null }));

it("saves every count of a team's lines from the Lineups tab", async () => {
  const settings = {
    max_lines: 3,
    max_pairs: 3,
    min_dressed: 8,
    max_skaters: 15,
    max_goalies: 2,
  };
  const act = vi.fn(async () => undefined);
  renderToStaticMarkup(
    <TeamLineups
      data={
        {
          lineupEnabled: true,
          matchPositions: true,
          honeEnabled: false,
          serverHoneEnabled: false,
          method: "smart",
          messages: { settings, overrides: ["max_skaters"] },
        } as unknown as TeamData
      }
      manager
      editable
      busy={false}
      act={act}
    />,
  );
  const chosen: [string, string, Record<string, number | null>][] = [
    ["Forward lines", "2", { max_lines: 2 }],
    ["Defense pairs", "2", { max_pairs: 2 }],
    ["Players needed to play", "10", { min_dressed: 10 }],
    ["Skater maximum", "", { max_skaters: null }],
    ["Goalie maximum", "1", { max_goalies: 1 }],
  ];
  for (const [label, value, patch] of chosen) {
    const choose = [...selects].find(
      ([name]) => name.toLowerCase() === label.toLowerCase(),
    )?.[1];
    expect(choose, `${label} in ${[...selects.keys()]}`).toBeDefined();
    choose?.(value);
    expect(act).toHaveBeenLastCalledWith({
      action: "settings-team",
      patch,
      base: settings,
    });
  }
});
