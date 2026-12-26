import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PlayerGameRow } from "./api";
import { SubSeatAnswer } from "./sub-answer";

vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original()),
  useQueryClient: () => ({}),
  useIsMutating: () => 0,
  useMutation: () => ({}),
}));
vi.mock("./next/signal", () => ({ useNeedsSignal: () => undefined }));
vi.mock("../../workspace", async (original) => ({
  ...(await original()),
  useWorkspace: () => ({ guild: "g" }),
}));
vi.mock("./api", async (original) => ({
  ...(await original()),
  useAct: () => () => undefined,
}));

const html = (more: Partial<PlayerGameRow>) =>
  renderToStaticMarkup(
    <SubSeatAnswer
      seat={{
        state: "accepted",
        askId: "a",
        seat: "skater",
        position: null,
      }}
      game={
        {
          id: "g",
          startsAt: 1_797_300_000,
          timeZone: "America/Los_Angeles",
          mine: { status: "in" },
          reconfirm: false,
          ...more,
        } as PlayerGameRow
      }
      now={1_797_000_000}
      left={async () => true}
    />,
  );
const chosen = (markup: string) => markup.match(/aria-pressed="true"/g)?.length;

describe("the answer of a sub who said yes", () => {
  it("is In, with the way out beside it", () => {
    const markup = html({});
    expect(markup).toContain("In");
    expect(markup).toContain("Can’t play");
    expect(markup).not.toContain("Maybe");
    expect(chosen(markup)).toBe(1);
  });
  it("has nothing chosen after a moved time", () => {
    expect(chosen(html({ reconfirm: true }))).toBeUndefined();
  });
});
