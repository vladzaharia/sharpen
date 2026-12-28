import { describe, expect, it } from "vitest";
import { type Action, press, row } from "../src/discord/parts";
import { messageRows } from "../src/discord-layout";
import { weekTicket } from "../src/team/ticket/week";

const emojiOf = (action: Action, to: string) =>
  (press(action, to) as { emoji?: { name?: string } }).emoji?.name?.replace(
    /^sharpen_|_[0-9a-f]{6}$/g,
    "",
  );

describe("the emoji of a button", () => {
  it("leaves In, Maybe, Out, Next and Change to their words", () => {
    for (const action of ["in", "maybe", "out"] as const)
      expect(emojiOf(action, `tm:game:g1:${action}`)).toBeUndefined();
    expect(emojiOf("card", "profile:edit")).toBeUndefined();
    expect(emojiOf("next", "tm:dm:1:-:my-games")).toBeUndefined();
  });

  it("follows what the button does, wherever it leads", () => {
    expect(emojiOf("calendar", "tm:me:-:my-games")).toBeUndefined();
    expect(emojiOf("leavelist", "tm:game:g1:out")).toBe("waitlist");
    expect(emojiOf("here", "tm:game:g1:here")).toBe("roll_here");
    expect(emojiOf("session", "sharpen:view:1")).toBe("blade");
    expect(emojiOf("session", "https://discord.com/channels/1/2/3")).toBe(
      "blade",
    );
  });

  it("keeps it on a message that lays out its own rows", () => {
    const [laid] = messageRows([row([press("leavelist", "tm:game:g1:out")])]);
    const [button] = laid?.components ?? [];
    expect(
      button?.type === 2 && "emoji" in button && button.emoji?.name,
    ).toMatch(/waitlist/);
  });
});

describe("a heading with a cut name", () => {
  it("has one ellipsis and no period behind it", ({ task }) => {
    // A typed name is not copy: the message rules do not read it.
    Object.assign(task.meta, { typedNames: true });
    const message = weekTicket({
      game: {
        id: "g1",
        kind: "game",
        opponent: "Everett Lumberjacks Oldtimers",
        starts_at: 1_800_000_000,
        time_zone: "America/Los_Angeles",
        rink: "Kraken Community Iceplex Rink 2",
        jersey: null,
      },
      state: "open",
      who: { groups: [] },
    } as unknown as Parameters<typeof weekTicket>[0]);
    const said = JSON.stringify(message);
    expect(said).toContain("vs Everett Lumberjacks Old… In or out?");
    expect(said).not.toContain("….");
  });
});
