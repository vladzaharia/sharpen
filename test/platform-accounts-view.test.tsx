import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ACCOUNTS_HEADING,
  AUDIT_REMOVED_METHOD,
  SIGN_IN_METHODS_HEADING,
  SIGN_OUT_EVERYWHERE,
} from "../src/copy";

vi.hoisted(() => {
  vi.stubGlobal("location", {
    origin: "https://sharpen.example",
    hostname: "sharpen.example",
    href: "https://sharpen.example/",
    pathname: "/",
    search: "",
  });
});

const ID = "100000000000000061";
vi.mock("../web/apps/office/states.css?url", () => ({
  default: "/states.css",
}));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ navigate: () => undefined }),
}));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({ invalidateQueries: () => undefined }),
  useIsFetching: () => 0,
  useMutation: () => ({
    mutate: () => undefined,
    reset: () => undefined,
    isPending: false,
    error: null,
  }),
}));
vi.mock("../web/staff-profile.css?url", () => ({ default: "/staff.css" }));
vi.mock("../web/profile-form.css?url", () => ({
  default: "/profile-form.css",
}));
const { AccountTable, AccountView, NoAccount } = await import(
  "../web/apps/office/platform/accounts"
);
const { Log } = await import("../web/apps/office/platform/audit");

const summary = (name: string, avatar?: string, discordId = ID) => ({
  discordId,
  name,
  avatar,
});
const view = (signedIn: boolean, methods?: object[]) =>
  renderToStaticMarkup(
    <AccountView
      csrf="c"
      account={
        {
          ...summary("skater"),
          methods: methods ?? [
            { id: "discord", label: "Discord", identity: "skater" },
          ],
          signedIn,
        } as never
      }
    />,
  );
const table = (accounts: ReturnType<typeof summary>[]) =>
  renderToStaticMarkup(
    <AccountTable
      accounts={accounts}
      searching={false}
      clear={() => undefined}
    />,
  );

describe("Accounts list", () => {
  it("lists accounts with their picture and Discord ID", () => {
    const out = table([
      summary("skater", "abc123"),
      summary("zamboni", undefined, "100000000000000062"),
    ]);
    expect(out).toContain(`aria-label="${ACCOUNTS_HEADING}"`);
    expect(out).toContain(`/avatars/${ID}/abc123.png`);
    expect(out).toContain("skater");
    expect(out).toContain("zamboni");
    expect(out).toContain("100000000000000062");
  });

  it("says there are no accounts yet when the directory is empty", () => {
    expect(table([]).replace(/<[^>]+>/g, "")).toContain("No accounts yet");
  });
});

describe("Account detail", () => {
  it("shows the Discord ID and the sign-out action above the methods", () => {
    const out = view(true);
    expect(out).toContain("Discord ID");
    expect(out).toContain(ID);
    expect(out).toContain(SIGN_IN_METHODS_HEADING);
    expect(out).toContain("<dt>Discord</dt>");
    expect(out).toMatch(
      new RegExp(
        `<button(?![^>]*disabled)[^>]*>${SIGN_OUT_EVERYWHERE}</button>`,
      ),
    );
    expect(out).not.toContain('role="dialog"');
    expect(out).not.toMatch(/Remove|Link account|Apple|Google|email/);
  });

  it("puts Remove on the Email row only, which shows no address", () => {
    const out = view(true, [
      { id: "discord", label: "Discord", identity: "skater", removable: false },
      { id: "email", label: "Email", removable: true },
    ]);
    const rows = out.match(/<div><dt>[\s\S]*?<\/div>/g) ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("<dt>Discord</dt>");
    expect(rows[0]).not.toContain("Remove");
    expect(rows[1]).toMatch(
      /<dt>Email<\/dt><dd><button[^>]*>Remove<\/button><\/dd>/,
    );
    expect(out).not.toContain("@");
  });

  it("keeps the label and looks disabled when the account is not signed in", () => {
    expect(view(false)).toMatch(
      new RegExp(`<button[^>]*disabled[^>]*>${SIGN_OUT_EVERYWHERE}</button>`),
    );
  });

  it("says so when no account has this Discord ID", () => {
    const out = renderToStaticMarkup(<NoAccount close={() => undefined} />);
    expect(out).toContain("No account with this Discord ID");
    expect(out).toContain('/platform/accounts"');
  });
});

describe("Audit", () => {
  it("shows a sign-out as the person's row, linked to their account", () => {
    const out = renderToStaticMarkup(
      <Log
        audit={[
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
        ]}
      />,
    );
    expect(out).toContain(AUDIT_REMOVED_METHOD);
    expect(out).toContain("skater");
    expect(out).toContain("Signed out everywhere");
    expect(out).toContain(`/platform/accounts/${ID}"`);
    expect(out).toContain('/platform/servers/100000000000000777"');
  });
});
