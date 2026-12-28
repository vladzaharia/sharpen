import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { workspaceKey } from "../../client";
import { PrivacyPage } from "./privacy";
import {
  type HonePrivacy,
  markPrivacySeen,
  privacyQuery,
} from "./privacy-read";
import { PrivacyFoot, PrivacyRow } from "./privacy-ways";

vi.mock("./privacy.css?url", () => ({ default: "/privacy.css" }));
vi.mock("./film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./learn/frame", () => ({
  Frame: ({ below }: { below: ReactNode }) => below,
}));
vi.mock("../player/settings-panel", () => ({
  SettingsRow: ({ name }: { name: string }) => name,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({}),
}));

const text = (seen: number | null): HonePrivacy => ({
  version: 2,
  seen,
  parts: [{ title: "Film", lines: ["First line.", "Second line."] }],
});
const key = [...workspaceKey("g"), "hone-privacy", "player"];

function shown(view: ReactNode, client: QueryClient) {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>{view}</QueryClientProvider>,
  );
  client.clear();
  return html;
}
const read = (data: HonePrivacy) => {
  const client = new QueryClient();
  client.setQueryData(key, data);
  return client;
};
const refused = async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retryOnMount: false } },
  });
  await client.prefetchQuery({
    queryKey: key,
    queryFn: () => Promise.reject(new Error("Team unavailable.")),
    retry: false,
  });
  return client;
};

const ways = (
  <>
    <PrivacyFoot guild="g" staff={false} open={() => {}} />
    <PrivacyRow guild="g" staff={false} />
  </>
);

describe("the way in to Hone+ privacy", () => {
  it("shows where the address answers", () => {
    const html = shown(ways, read(text(2)));
    expect(html).toContain(">Privacy</button>");
    expect(html).toContain("Hone+ privacy");
  });
  it("shows nothing where the address refuses or fails", async () => {
    const html = shown(ways, await refused());
    expect(html).not.toContain("Privacy</");
    expect(html).not.toContain("Hone+ privacy");
  });
  it.each([
    ["nothing seen", null, false],
    ["an older version seen", 1, true],
    ["this version seen", 2, false],
  ])("says it changed only for %s", (_, seen, changed) => {
    const html = shown(
      <PrivacyFoot guild="g" staff={false} open={() => {}} />,
      read(text(seen)),
    );
    expect(html.includes("Hone+ privacy changed")).toBe(changed);
    expect(html.includes(">Privacy</button>")).toBe(!changed);
  });
});

describe("the page", () => {
  it("shows every line of a part under its heading", () => {
    const html = shown(
      <PrivacyPage guild="g" staff={false} onBack={() => {}} />,
      read(text(2)),
    );
    expect(html).toContain(
      "<h2>Film</h2><p>First line.</p><p>Second line.</p>",
    );
  });
  it("says it couldn’t load, with a way to try again", async () => {
    const html = shown(
      <PrivacyPage guild="g" staff={false} onBack={() => {}} />,
      await refused(),
    );
    expect(html).toContain("Couldn’t load Hone+ privacy");
    expect(html).toContain("Try again");
  });
});

it("marks a version seen once, and only a newer one", () => {
  const send = vi.fn();
  const sent = { current: 0 };
  markPrivacySeen(undefined, sent, send);
  markPrivacySeen(text(2), sent, send);
  expect(send).not.toHaveBeenCalled();
  markPrivacySeen(text(null), sent, send);
  markPrivacySeen(text(1), sent, send);
  expect(send.mock.calls).toEqual([[2]]);
});

it("asks the address of the app it stands in", () => {
  expect(privacyQuery("g", true).queryKey.at(-1)).toBe("gameday");
});
