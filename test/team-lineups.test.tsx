import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { TeamData } from "../web/apps/office/team-data";
import { TeamLineups } from "../web/apps/office/team-lineups";

/** Each count, as its label and what leaving it with a value does. */
const counts = new Map<string, (value: string) => void>();
vi.mock("../web/ui", async (original) => ({
  ...(await original<typeof import("../web/ui")>()),
  NumberField: (props: {
    label: string;
    onBlur: (event: { currentTarget: { value: string } }) => void;
  }) => {
    counts.set(props.label, (value) =>
      props.onBlur({ currentTarget: { value } }),
    );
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
    const leave = counts.get(label);
    expect(leave, `${label} in ${[...counts.keys()]}`).toBeDefined();
    leave?.(value);
    expect(act).toHaveBeenLastCalledWith({
      action: "settings-team",
      patch,
      base: settings,
    });
  }
});
