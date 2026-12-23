import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNTS_HEADING,
  AUDIT_REMOVED_METHOD,
  SIGN_IN_METHODS_HEADING,
  SIGN_OUT_EVERYWHERE,
} from "../src/copy";

const place = vi.hoisted(() => {
  const place = {
    origin: "https://sharpen.example",
    hostname: "sharpen.example",
    href: "https://sharpen.example/",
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
vi.mock("../web/profile-form.css?url", () => ({
  default: "/profile-form.css",
}));
vi.mock("../web/workspace", () => ({
  ExternalLink: ({ children }: { children: unknown }) => children,
  useSignOut: () => ({ pending: false, signOut: () => undefined }),
}));
const { PlatformApp } = await import("../web/platform");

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
const headingRow = (out: string) =>
  /<div class="preference-heading">([\s\S]*?)<\/div>/.exec(out)?.[1] ?? "";
const page = (path: string) => {
  place.pathname = path;
  place.href = place.origin + path;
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
    expect(out.match(/<h1.*?<\/h1>/s)?.[0].replace(/<[^>]*>/g, "")).toBe(
      ACCOUNTS_HEADING,
    );
    expect(out).toContain('placeholder="Name or Discord ID"');
    expect(out).toContain(`aria-label="${ACCOUNTS_HEADING}"`);
    expect(out.match(/href="\/platform\/accounts\/\d+"/g)).toHaveLength(2);
    expect(out).toContain(`/avatars/${ID}/abc123.png`);
    expect(out).toContain(`href="/platform/accounts/${ID}"`);
    expect(out).toContain("100000000000000062");
    expect(keys[0]).toEqual(["platform", "accounts", "list", ""]);
  });

  it("says there are no accounts yet when the directory is empty", () => {
    read = ok({ csrf: "c", accounts: [] });
    const empty = page("/platform/accounts");
    expect(empty).toContain("No accounts yet.");
  });
});

describe("Account detail", () => {
  it("puts the sign-out action in the heading row, above the methods", () => {
    read = detail(true);
    const out = page(`/platform/accounts/${ID}`);
    expect(out).toContain("skater");
    expect(out).toContain("Discord ID");
    expect(out).toContain(ID);
    expect(out).toContain(`<h2>${SIGN_IN_METHODS_HEADING}</h2>`);
    expect(out).toContain("<dt>Discord</dt>");
    expect(headingRow(out)).toMatch(
      new RegExp(
        `<h2>${SIGN_IN_METHODS_HEADING}</h2><button(?![^>]*disabled)[^>]*>${SIGN_OUT_EVERYWHERE}</button>`,
      ),
    );
    // The row's styles ship with the section, not with the page around it.
    expect(out).toContain('href="/staff.css"');
    expect(out).toContain('href="/profile-form.css"');
    expect(out).not.toContain('role="dialog"');
    expect(out).not.toMatch(/Remove|Link account|Apple|Google|email/);
    expect(keys[0]).toEqual(["platform", "accounts", "detail", ID]);
  });

  it("puts Remove on the Email row only, which shows no address", () => {
    read = ok({
      csrf: "c",
      account: {
        ...summary("skater"),
        methods: [
          {
            id: "discord",
            label: "Discord",
            identity: "skater",
            removable: false,
          },
          { id: "email", label: "Email", removable: true },
        ],
        signedIn: true,
      },
    });
    const out = page(`/platform/accounts/${ID}`);
    const rows = out.match(/<div><dt>[\s\S]*?<\/div>/g) ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("<dt>Discord</dt>");
    expect(rows[0]).not.toContain("Remove");
    expect(rows[1]).toMatch(
      /<dt>Email<\/dt><dd><button[^>]*>Remove<\/button><\/dd>/,
    );
    expect(out).not.toContain("@");
    expect(out).not.toContain('role="dialog"');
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

describe("Audit", () => {
  it("shows a sign-out as the person's row, linked to their account", () => {
    read = ok({
      csrf: "c",
      audit: [
        {
          id: 1,
          at: 1_700_000_000_000,
          operatorId: "100000000000000900",
          action: "sign-out-everywhere",
          guildId: null,
          accountId: ID,
          name: "skater",
        },
        {
          id: 2,
          at: 1_700_000_000_000,
          operatorId: "100000000000000900",
          action: "suspend",
          guildId: "100000000000000777",
          accountId: null,
          name: null,
        },
        {
          id: 3,
          at: 1_700_000_000_000,
          operatorId: "100000000000000900",
          action: "remove-method",
          guildId: null,
          accountId: ID,
          name: "skater",
        },
      ],
    });
    const out = page("/platform/audit");
    expect(out).toContain(AUDIT_REMOVED_METHOD);
    expect(out).toContain("skater");
    expect(out).toContain("Signed out everywhere");
    expect(out).toContain(`href="/platform/accounts/${ID}"`);
    expect(out).toContain('href="/platform/servers/100000000000000777"');
  });
});

describe("Platform navigation", () => {
  it("has four items with one icon each, and marks the current page", () => {
    read = ok({ csrf: "c", accounts: [] });
    for (const [path, current] of [
      ["/platform", "Servers"],
      ["/platform/audit", "Audit"],
      ["/platform/promotion", "Promotions"],
      ["/platform/accounts", "Accounts"],
      [`/platform/accounts/${ID}`, "Accounts"],
    ] as const) {
      read = path.startsWith("/platform/accounts/")
        ? detail(true)
        : ok({ csrf: "c", accounts: [], servers: [], audit: [], next: null });
      const nav = /<nav[\s\S]*?<\/nav>/.exec(page(path))?.[0] ?? "";
      const links = nav.match(/<a [\s\S]*?<\/a>/g) ?? [];
      expect(links).toHaveLength(4);
      for (const link of links) expect(link.match(/<svg/g)).toHaveLength(1);
      const marked = links.filter((link) => link.includes("aria-current"));
      expect(marked).toHaveLength(1);
      expect(marked[0]).toContain(current);
    }
  });
});
