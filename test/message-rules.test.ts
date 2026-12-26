import { describe, expect, it } from "vitest";
import { RINK_GUIDES } from "../src/core/rink-guides";
import { actionEmoji, COMPONENTS_V2, linkEmoji } from "../src/discord-layout";
import { componentEmoji, textEmoji } from "../src/emojis";
import { publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import { noMentions } from "../src/protocol";
import { PACKS } from "../src/stick-puck/packs/index";
import { errorControls } from "../src/workshop";
import {
  discordRequestMessages,
  interactionMessages,
  messageViolations,
  titleCase,
} from "./message-rules";

const message = (text: string, label = "Open") => ({
  flags: COMPONENTS_V2,
  allowed_mentions: noMentions,
  components: [
    {
      type: 17,
      components: [
        { type: 10, content: text },
        { type: 1, components: [{ type: 2, style: 2, label, custom_id: "x" }] },
      ],
    },
  ],
});

describe("message rules", () => {
  it("checks legacy replies and edits, and ignores defers and modals", () => {
    const withoutFlag = { ...message("Try again"), flags: undefined };
    const legacy = { content: "Try again", flags: 64 };
    expect(interactionMessages({ type: 4, data: legacy })).toEqual([legacy]);
    const messages = interactionMessages({ type: 7, data: withoutFlag });
    expect(messages.flatMap(messageViolations)).toEqual([
      "missing Components V2 flag: Try again",
    ]);
    expect(interactionMessages({ type: 5, data: { flags: 64 } })).toEqual([]);
    expect(interactionMessages({ type: 9, data: { components: [] } })).toEqual(
      [],
    );
  });

  it("checks Discord message writes even when the body lacks the flag", async () => {
    const withoutFlag = { ...message("Try again"), flags: undefined };
    const post = { method: "POST", body: JSON.stringify(withoutFlag) };
    const discord = "https://discord.com/api/v10";
    const sent = await discordRequestMessages(
      `${discord}/channels/1/messages`,
      post,
    );
    expect(sent.flatMap(messageViolations)).toEqual([
      "missing Components V2 flag: Try again",
    ]);
    const cleared = { ...message("Try again"), content: null, embeds: [] };
    const edited = await discordRequestMessages(
      `${discord}/webhooks/1/token/messages/@original`,
      {
        method: "PATCH",
        body: JSON.stringify(cleared),
      },
    );
    expect(edited).toEqual([cleared]);
    expect(edited.flatMap(messageViolations)).toEqual([]);
    expect(
      await discordRequestMessages(`${discord}/users/@me/channels`, post),
    ).toEqual([]);
  });

  it("rejects an emoji beside two timestamps and nothing else", () => {
    const line = "<:sharpen_game:1> <t:1894161600:F> · <t:1894161600:R>";
    expect(messageViolations(message(line)).join()).toContain("bare value");
    expect(
      messageViolations(
        message(
          `${line.replace("<:sharpen_game:1> ", "<:sharpen_game:1> Game ")}`,
        ),
      ).join(),
    ).not.toContain("bare value");
  });
  it("takes official arena and sheet names as proper names", () => {
    const names = Object.values(PACKS).flatMap((pack) =>
      pack.rinks.map((rink) => rink.name),
    );
    expect(names.length).toBeGreaterThan(40);
    for (const name of names) expect(titleCase(`Open ${name}`)).toBe(false);
    for (const guide of RINK_GUIDES) {
      for (const name of [guide.name, ...guide.sheets])
        expect(titleCase(`Open ${name}`)).toBe(false);
    }
    expect(titleCase("Open Main Rink Guide")).toBe(true);
    expect(titleCase("Open Another Name")).toBe(true);
  });
  it("rejects Title Case in labels and keeps defined terms", () => {
    expect(titleCase("Ice Owls vs Lake Lanterns")).toBe(false);
    expect(titleCase("Ice Owls vs Lake Lanterns Game Moved")).toBe(true);
    expect(titleCase("Add as Spare")).toBe(true);
    expect(titleCase("Confirm 10 Passes")).toBe(true);
    expect(titleCase("Add as spare")).toBe(false);

    expect(messageViolations(message("Hi", "Move Pat In")).join()).toContain(
      "title case button",
    );
  });
  it("gives the lineup emojis one meaning each", () => {
    for (const id of ["tm:game:g:lineup", "tm:game:g:update"])
      expect(actionEmoji(id)).toBeUndefined();
    // Both send the lineup out.
    for (const id of ["tm:game:g:publish", "tm:game:g:publish-anyway"])
      expect(actionEmoji(id)).toBe("lineup_published");
  });
  it("keeps the team emoji out of titles, and emojis in titles to a status", () => {
    const team = textEmoji("team");
    const stats = textEmoji("stats");
    expect(messageViolations(message(`## ${team} Blue Team`)).join()).toContain(
      "team emoji in a title",
    );
    expect(
      messageViolations(message(`## Teams\n${team} Blue\n${team} Red`)).join(),
    ).not.toContain("team emoji");
    expect(
      messageViolations(message(`## ${stats} Statistics`)).join(),
    ).toContain("not a status");
  });
  it("rejects a heading with a period, a zero-padded number and a wrong plural", () => {
    expect(messageViolations(message("## Done.")).join()).toContain("period");
    expect(messageViolations(message("Jersey 07 is out")).join()).toContain(
      "zero-padded",
    );
    expect(messageViolations(message("1 pairs left")).join()).toContain(
      "plural",
    );
    expect(messageViolations(message("2 pair left")).join()).toContain(
      "plural",
    );
    expect(messageViolations(message("1 pair, 2 pairs")).join()).toBe("");
    for (const bad of [
      "2 skater left",
      "3 goalie left",
      "12 skater spot left",
      "1 skater spots left",
    ])
      expect(messageViolations(message(bad)).join()).toContain("plural");
    expect(messageViolations(message("1 goalie spot left")).join()).toBe("");
    expect(
      messageViolations(
        message("12 skater spots left · 1 goalie spot left"),
      ).join(),
    ).toBe("");
  });
  it("rejects a position shown in the middle of a label", () => {
    expect(titleCase("Line 1 Center")).toBe(true);
    expect(titleCase("Line 1 center")).toBe(false);
  });
  it("gives every cancel action the cancel emoji, in a DM too", () => {
    const cancel = componentEmoji("cancel");
    for (const id of [
      "sharpen:cancel:session-1",
      "tm:dm:100000000000000002:session-1:cancel",
      "tm:game:g:cancel",
    ])
      expect(componentEmoji(actionEmoji(id) ?? "sharpen")).toEqual(cancel);
  });
  it("gives each error a control that relates to it, never the generic pair alone for a form", () => {
    const labels = (id?: string) =>
      errorControls(id).flatMap((row) =>
        row.components.map((c) => ("label" in c ? c.label : "")),
      );
    expect(labels("sharpen:create")).toEqual(["New session"]);
    expect(labels("sharpen:create:100000000000000002")).toEqual([
      "New session",
    ]);
    // No error offers Hollows unless it came from a hollow control.
    for (const id of [undefined, "sharpen:unknown", "sharpen:create"])
      expect(labels(id)).not.toContain("Hollows");
    expect(labels("hollows:request")).toEqual(["Hollows"]);
  });
  it("sends Open dashboard to the dashboard only", () => {
    const link = (url: string, label: string) => ({
      flags: COMPONENTS_V2,
      allowed_mentions: noMentions,
      components: [
        {
          type: 17,
          components: [
            { type: 10, content: "Hi" },
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 5,
                  label,
                  url,
                  emoji: componentEmoji(linkEmoji(url)),
                },
              ],
            },
          ],
        },
      ],
    });
    expect(
      messageViolations(
        link("https://sharpen.here/teams/t1", "Open dashboard"),
      ).join(),
    ).toContain("Open dashboard that leads elsewhere");
    expect(
      messageViolations(
        link(publicUrl("/dashboard", CANONICAL_ORIGIN), "Open dashboard"),
      ).join(),
    ).toBe("");
  });

  it("reports a link to Sharpen on a host that does not serve its page", () => {
    expect(
      messageViolations(
        message("[Dashboard](https://sharpen.here/dashboard)"),
      ).join(),
    ).toContain("link not built with publicUrl");
  });
});

it("counts a name with an underscore as the reader sees it", () => {
  const title = `${"a".repeat(29)}\\_${"b".repeat(30)}`;
  expect(
    messageViolations({
      flags: 32768,
      components: [{ type: 10, content: `### ${title}` }],
    }).filter((found) => found.startsWith("first line")),
  ).toEqual([]);
});
