import { describe, expect, it } from "vitest";
import { type Action, headline, press, row } from "../src/discord/parts";
import { messageRows } from "../src/discord-layout";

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
    expect(emojiOf("calendar", "tm:me:-:my-games")).toBe("calendar");
    expect(emojiOf("leavelist", "tm:game:g1:out")).toBe("waitlist");
    expect(emojiOf("here", "tm:game:g1:here")).toBe("roll_here");
    expect(emojiOf("session", "sharpen:view:1")).toBe("blade");
    expect(emojiOf("session", "https://discord.com/channels/1/2/3")).toBe(
      "blade",
    );
  });

  it("keeps it on a message that lays out its own rows", () => {
    const [laid] = messageRows([row([press("calendar", "tm:me:-:my-games")])]);
    const [button] = laid?.components ?? [];
    expect(
      button?.type === 2 && "emoji" in button && button.emoji?.name,
    ).toMatch(/calendar/);
  });
});

describe("a title longer than a phone's first line", () => {
  it("keeps the news as the heading and puts the team below", () => {
    const news = "Mendoza is suspended for 2 games and on Wed's lines";
    expect(headline(`Ice Owls: ${news}`, ": ")).toEqual({
      say: news,
      under: ["Ice Owls"],
    });
    expect(headline(`<:a:1> Ice Owls: ${news}`, ": ")).toEqual({
      say: `<:a:1> ${news}`,
      under: ["Ice Owls"],
    });
  });

  it("puts the game and day below, and leaves a short title whole", () => {
    const title =
      "Late out · vs Wolverines of the Northern Valley, Wednesday night";
    expect(headline(title, " · ")).toEqual({
      say: "Late out",
      under: ["vs Wolverines of the Northern Valley, Wednesday night"],
    });
    expect(headline("Ice Owls: short", ": ").under).toEqual([]);
  });
});
