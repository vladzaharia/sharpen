import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { shirtColors } from "../../../../src/team/coaching/replay-print";
import { type Draft, kits, type Player } from "./model";
import { PlayerForm, PlayerLinks, Uniforms } from "./uniforms";

const roster = [
  { id: "one", name: "First", number: "0" },
  { id: "two", name: "Second", number: "7" },
];
const players: Player[] = [
  { personId: "one", role: "skater", number: "0" },
  { personId: "two", role: "skater", number: "7", color: 14 },
];

function form(kind: string, links = players) {
  const game = {
    id: "g",
    kind,
    startsAt: 1,
    endsAt: 2,
    rink: "",
    opponent: "",
  };
  const draft: Draft = {
    level: "own",
    home: "",
    away: "",
    date: "",
    time: "",
    minutes: "",
    colors: kits(),
    kitsConfirmed: false,
    players: links,
    playersConfirmed: false,
    sources: [],
  };
  const props = { draft, game, edit: vi.fn() };
  return renderToStaticMarkup(
    <>
      <Uniforms {...props} team="Team" />
      <PlayerLinks {...props} roster={roster} />
      {links.map((player, i) => (
        <PlayerForm
          key={player.personId}
          id={player.personId}
          place={i + 1}
          people={roster}
          game={game}
          player={player}
          set={vi.fn()}
          onSave={vi.fn()}
        />
      ))}
    </>,
  );
}

vi.mock("./kits.css?url", () => ({ default: "/kits.css" }));

describe("Rally sweater choices", () => {
  it.each(["practice", "scrimmage"])(
    "offers the palette per %s player without a side or preset",
    (kind) => {
      expect(form(kind, [])).not.toContain("Sweater color");
      const html = form(kind);
      expect(html).not.toMatch(/Game jerseys|Home|Away/);
      const controls = [
        ...html.matchAll(
          /<label for="([^"]+)">Sweater color<\/label>(<select[^>]*>.*?<\/select>)/g,
        ),
      ];
      expect(controls).toHaveLength(2);
      expect(controls[0]?.[1]).not.toEqual(controls[1]?.[1]);
      for (const [, id, select] of controls) {
        expect(select).toContain(`id="${id}"`);
        expect(select).toContain("required");
        const choices = [
          ...(select ?? "").matchAll(
            /<option value="(\d+)"[^>]*>([^<]+)<\/option>/g,
          ),
        ];
        expect(choices.map(([, value, name]) => [Number(value), name])).toEqual(
          shirtColors.map((name, value) => [value, name]).slice(1),
        );
      }
      expect(controls[0]?.[2]).toContain('<option value="" selected="">');
      expect(controls[1]?.[2]).toContain(
        '<option value="14" selected="">Light blue',
      );
    },
  );

  it.each(["game", "playoff"])("keeps the two team kits for a %s", (kind) => {
    const html = form(kind);
    expect(html).toContain("Game jerseys");
    expect(html).not.toContain("Sweater color");
  });
});
