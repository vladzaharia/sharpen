import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Drawing } from "../../../../src/team/coaching/clip-drawing";
import { Cues, SendDrawing } from "./clip-send";
import type { Surface } from "./model";
import type { Sendable } from "./sendable";

const signal = vi.hoisted(() => ({ on: true }));
vi.mock("../../../offline/signal", () => ({ useSignal: () => signal }));
vi.mock("./clip-send.css?url", () => ({ default: "/clip-send.css" }));
vi.mock("../replay/clips-list", () => ({ Still: () => <img alt="" /> }));
vi.mock("../../../shell/account/block", () => ({ BlockButton: () => null }));
// A task opens in the browser, beside its page or over it.
vi.mock("../../../shell/side", () => ({
  Task: ({
    title,
    children,
    footer,
  }: {
    title: string;
    children: ReactNode;
    footer: ReactNode;
  }) => (
    <section aria-label={title}>
      {children}
      {footer}
    </section>
  ),
}));

const surface = {
  data: { practice: { self: { id: "captain" } } },
} as unknown as Surface;
const drawing = { at: 75 } as Drawing;
const player = (id: string, name: string, sent = false): Sendable => ({
  player: id,
  name,
  habit: "scout0",
  game: "g",
  clip: `c-${id}`,
  sent,
});
const sheet = (players: Sendable[]) =>
  renderToStaticMarkup(
    <SendDrawing
      surface={surface}
      players={players}
      drawing={drawing}
      onClose={() => {}}
      onSent={() => {}}
    >
      <canvas />
    </SendDrawing>,
  );

describe("Send clip", () => {
  it("shows the still and the players, with nobody chosen and no words", () => {
    signal.on = true;
    const html = sheet([player("a", "Moreau"), player("b", "Germaine", true)]);
    expect(html).toContain('aria-label="Draw and send"');
    expect(html).toContain("<canvas>");
    expect(html).toContain("Moreau");
    expect(html).toContain('<span class="sr-only">, sent</span>');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toMatch(/<textarea[^>]*><\/textarea>/);
    expect(html).toContain("Only the people you pick see it");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Send clip<\/button>/);
  });

  it("says there is no signal", () => {
    signal.on = false;
    expect(sheet([player("a", "Moreau")])).toContain("No signal");
    signal.on = true;
  });
});

const card = (
  cue: { words: string; drawing?: Drawing },
  drawn?: () => ReactNode,
) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <Cues
        surface={
          {
            data: {
              team: "t",
              cues: [
                {
                  clip: "c",
                  game: "g",
                  habit: "scout0",
                  from: "Hollander",
                  person: "p",
                  ...cue,
                },
              ],
            },
          } as unknown as Surface
        }
        findings={
          [
            {
              key: "scout0",
              games: [
                {
                  id: "g",
                  clips: [{ id: "c", at: 70, replay: { start: 60, end: 90 } }],
                },
              ],
            },
          ] as never
        }
        watch={() => {}}
        drawn={drawn}
      />
    </QueryClientProvider>,
  );

describe("a received clip", () => {
  it("shows the words, and nothing about a drawing without one", () => {
    const html = card({ words: "Stay high" });
    expect(html).toContain("From Hollander");
    expect(html).toContain("<p>Stay high</p>");
    expect(html).not.toContain("rawing");
  });

  it("says a drawing came where it cannot be painted", () => {
    const html = card({ words: "", drawing });
    expect(html).toContain("With a drawing");
    expect(html).not.toContain("<p></p>");
  });

  it("shows the drawing in place of the still where it can be painted", () => {
    const html = card({ words: "", drawing }, () => <canvas />);
    expect(html).toContain("<canvas>");
    expect(html).not.toContain("With a drawing");
  });

  it("says when the clip no longer holds the moment", () => {
    const html = card({ words: "", drawing: { at: 200 } as Drawing }, () => (
      <canvas />
    ));
    expect(html).toContain("Drawing no longer available");
    expect(html).not.toContain("<canvas>");
  });
});
