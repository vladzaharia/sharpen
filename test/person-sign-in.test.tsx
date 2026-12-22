import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_IN_METHODS_HEADING, SIGN_OUT_EVERYWHERE } from "../src/copy";
import { MethodList } from "../web/sign-in-methods";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

const P = "100000000000000061";
type Read = {
  isPending: boolean;
  isError: boolean;
  data?: unknown;
  error?: Error;
  refetch: () => void;
};
let read: Read;
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: () => read,
  useQueryClient: () => ({ invalidateQueries: () => undefined }),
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
vi.mock("../web/workspace", () => ({ useWorkspace: () => ({ guild: "g" }) }));
const { PersonSignIn } = await import("../web/person-sign-in");

const account = (signedIn: boolean) => ({
  isPending: false,
  isError: false,
  refetch: () => undefined,
  data: {
    csrf: "c",
    account: {
      discordId: P,
      name: "skater",
      methods: [
        {
          id: "discord",
          label: "Discord",
          identity: "skater",
          removable: false,
        },
      ],
      signedIn,
    },
  },
});
const html = () =>
  renderToStaticMarkup(<PersonSignIn discordId={P} name="Skater" />);

describe("MethodList", () => {
  it("renders one row per method in order; renders nothing for none", () => {
    const out = renderToStaticMarkup(
      <MethodList
        methods={[
          {
            id: "discord",
            label: "Discord",
            identity: "skater",
            removable: false,
          },
          {
            id: "discord",
            label: "Second",
            identity: "other",
            removable: false,
          },
        ]}
      />,
    );
    expect(out.match(/<dt>/g)).toHaveLength(2);
    expect(out.indexOf("Discord")).toBeLessThan(out.indexOf("Second"));
    expect(out).toContain(
      '<dd class="method-value" title="skater">skater</dd>',
    );
    expect(out).not.toContain("<svg");
    expect(renderToStaticMarkup(<MethodList methods={[]} />)).toBe("");
  });
});

describe("PersonSignIn", () => {
  beforeEach(() => {
    read = account(true) as Read;
  });

  it("puts the sign-out action in the heading row, above the methods", () => {
    const out = html();
    expect(out).toContain(`<h2>${SIGN_IN_METHODS_HEADING}</h2>`);
    expect(out).toContain("<dt>Discord</dt>");
    expect(out).toContain(
      '<dd class="method-value" title="skater">skater</dd>',
    );
    expect(out).toMatch(
      new RegExp(
        `<div class="preference-heading"><h2>${SIGN_IN_METHODS_HEADING}</h2><button(?![^>]*disabled)[^>]*>${SIGN_OUT_EVERYWHERE}</button></div>`,
      ),
    );
    // The row's styles ship with the section, not with the page around it.
    expect(out).toContain('href="/profile-form.css"');
    expect(out).toContain('href="/staff.css"');
    expect(out).not.toContain("badge");
    // The confirmation opens only on demand.
    expect(out).not.toContain('role="dialog"');
  });

  it("keeps the label and looks disabled when the person is not signed in", () => {
    read = account(false) as Read;
    expect(html()).toMatch(
      new RegExp(`<button[^>]*disabled[^>]*>${SIGN_OUT_EVERYWHERE}</button>`),
    );
  });

  it("renders nothing for a person who never signed in, or while reading", () => {
    read = { ...account(true), data: { csrf: "c", account: null } } as Read;
    expect(html()).toBe("");
    read = { isPending: true, isError: false, refetch: () => undefined };
    expect(html()).toBe("");
  });

  it("shows a failure with retry when the read fails", () => {
    read = {
      isPending: false,
      isError: true,
      error: new Error("Read failed."),
      refetch: () => undefined,
    };
    const out = html();
    expect(out).toContain("Read failed.");
    expect(out).toContain("Try again");
  });
});
