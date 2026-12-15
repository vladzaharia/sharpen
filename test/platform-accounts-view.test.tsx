import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNTS_HEADING,
  NO_MATCHING_ACCOUNTS,
  SIGN_IN_METHODS_HEADING,
  SIGN_OUT_EVERYWHERE,
} from "../src/copy";

const place = vi.hoisted(() => {
  const place = {
    origin: "https://sharpen.example",
    pathname: "/",
    search: "",
  };
  vi.stubGlobal("location", place);
  return place;
});

const ID = "100000000000000061";
type Read = {
  isPending: boolean;
  isError: boolean;
  isSuccess?: boolean;
  data?: unknown;
  error?: Error;
  refetch: () => void;
};
let read: Read;
const keys: unknown[] = [];
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: (options: { queryKey: unknown }) => {
    keys.push(options.queryKey);
    return read;
  },
  useQueryClient: () => ({ invalidateQueries: () => undefined }),
  useInfiniteQuery: () => ({
    ...read,
    data: { pages: [{ csrf: "c", servers: [], next: null }] },
    hasNextPage: false,
  }),
  useIsFetching: () => 0,
  useMutation: () => ({
    mutate: () => undefined,
    reset: () => undefined,
    isPending: false,
    error: null,
  }),
}));
vi.mock("../web/platform.css?url", () => ({ default: "/platform.css" }));
vi.mock("../web/staff-profile.css?url", () => ({ default: "/staff.css" }));
vi.mock("../web/workspace", () => ({
  ExternalLink: ({ children }: { children: unknown }) => children,
  useSignOut: () => ({ pending: false, signOut: () => undefined }),
}));
const { PlatformApp } = await import("../web/platform");
const source = (await import("../web/platform.tsx?raw")).default;

const ok = (data: unknown): Read => ({
  isPending: false,
  isError: false,
  isSuccess: true,
  refetch: () => undefined,
  data,
});
const summary = (name: string, avatar?: string, discordId = ID) => ({
  discordId,
  name,
  avatar,
});
const page = (path: string) => {
  place.pathname = path;
  vi.stubGlobal("location", place);
  return renderToStaticMarkup(<PlatformApp />);
};
const detail = (signedIn: boolean) =>
  ok({
    csrf: "c",
    account: {
      ...summary("skater"),
      methods: [{ id: "discord", label: "Discord", identity: "skater" }],
      signedIn,
    },
  });

beforeEach(() => {
  keys.length = 0;
  read = ok({ csrf: "c", accounts: [] });
});

describe("Accounts list", () => {
  it("lists the newest accounts and searches by name or Discord ID", () => {
    read = ok({
      csrf: "c",
      accounts: [
        summary("skater", "abc123"),
        summary("zamboni", undefined, "100000000000000062"),
      ],
    });
    const out = page("/platform/accounts");
    expect(out).toContain(`<h1>${ACCOUNTS_HEADING}</h1>`);
    expect(out).toContain('placeholder="Name or Discord ID"');
    expect(out).toContain(`aria-label="${ACCOUNTS_HEADING}"`);
    expect(out.match(/href="\/platform\/accounts\/\d+"/g)).toHaveLength(2);
    expect(out).toContain(`/avatars/${ID}/abc123.png`);
    expect(out).toContain(`href="/platform/accounts/${ID}"`);
    expect(out).toContain("100000000000000062");
    expect(keys[0]).toEqual(["platform", "accounts", "list", ""]);
    // The search is debounced as the People directory is.
    expect(source).toMatch(/setTimeout\([\s\S]{0,120}250\)/);
  });

  it("offers Clear search when nothing matches, and nothing for demo accounts", () => {
    read = ok({ csrf: "c", accounts: [] });
    const empty = page("/platform/accounts");
    expect(empty).not.toContain(NO_MATCHING_ACCOUNTS);
    expect(empty).toContain("No accounts yet.");
    expect(source).toMatch(
      /NO_MATCHING_ACCOUNTS[\s\S]{0,400}Clear search|Clear search[\s\S]{0,400}NO_MATCHING_ACCOUNTS/,
    );
    expect(source).not.toMatch(/demo|review/i);
  });
});

describe("Account detail", () => {
  it("shows the account's methods under the heading with the action beside it", () => {
    read = detail(true);
    const out = page(`/platform/accounts/${ID}`);
    expect(out).toContain("skater");
    expect(out).toContain("Discord ID");
    expect(out).toContain(ID);
    expect(out).toContain(`<h2>${SIGN_IN_METHODS_HEADING}</h2>`);
    expect(out).toContain("<dt>Discord</dt>");
    expect(out).toMatch(
      new RegExp(
        `<button(?![^>]*disabled)[^>]*>${SIGN_OUT_EVERYWHERE}</button>`,
      ),
    );
    expect(out).not.toContain('role="dialog"');
    expect(out).not.toMatch(/Remove|Link account|Apple|Google|email/);
    expect(keys[0]).toEqual(["platform", "accounts", "detail", ID]);
  });

  it("signs an account out everywhere after confirming", () => {
    // The click flow, request body and toast are asserted in the browser check.
    expect(source).toMatch(/signOutEverywhereTitle\(/);
    expect(source).toMatch(/signedOutEverywhere\(/);
    expect(source).toMatch(
      /useMutationPost\(\s*`\/api\/platform\/accounts\/\$\{[^}]+\}\/sign-out`/,
    );
    expect(source).toMatch(/send\(\{\}, "sign-out"\)/);
    expect(source).toMatch(/queryKey: \["platform", "accounts"\]/);
  });

  it("keeps the label and looks disabled when the account is not signed in", () => {
    read = detail(false);
    expect(page(`/platform/accounts/${ID}`)).toMatch(
      new RegExp(`<button[^>]*disabled[^>]*>${SIGN_OUT_EVERYWHERE}</button>`),
    );
  });

  it("says so when no account has this Discord ID", async () => {
    const { ApiError } = await import("../web/client");
    read = {
      isPending: false,
      isError: true,
      error: new ApiError("Not found.", 404),
      refetch: () => undefined,
    };
    const out = page(`/platform/accounts/${ID}`);
    expect(out).toContain("No account with this Discord ID.");
    expect(out).toContain('href="/platform/accounts"');
  });
});

describe("Platform navigation", () => {
  it("has three items with one icon each, and marks the current page", () => {
    read = ok({ csrf: "c", accounts: [] });
    for (const [path, current] of [
      ["/platform", "Servers"],
      ["/platform/audit", "Audit"],
      ["/platform/accounts", "Accounts"],
      [`/platform/accounts/${ID}`, "Accounts"],
    ] as const) {
      read = path.startsWith("/platform/accounts/")
        ? detail(true)
        : ok({ csrf: "c", accounts: [], servers: [], audit: [], next: null });
      const nav = /<nav[\s\S]*?<\/nav>/.exec(page(path))?.[0] ?? "";
      const links = nav.match(/<a [\s\S]*?<\/a>/g) ?? [];
      expect(links).toHaveLength(3);
      for (const link of links) expect(link.match(/<svg/g)).toHaveLength(1);
      const marked = links.filter((link) => link.includes("aria-current"));
      expect(marked).toHaveLength(1);
      expect(marked[0]).toContain(current);
    }
  });
});
