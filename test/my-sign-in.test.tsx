import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ADD_EMAIL,
  CHANGE_NEEDS_DISCORD,
  METHODS_WHO_SEES,
  REMOVE,
  SIGN_IN_METHODS_HEADING,
} from "../src/copy";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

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
vi.mock("../web/my-sign-in.css?url", () => ({ default: "/my-sign-in.css" }));
// Layers portal out of server markup, so show their parts in place.
vi.mock("../web/ui", async (original) => {
  const ui = await original<typeof import("../web/ui")>();
  return {
    ...ui,
    Modal: ({ title, children, footer }: Record<string, React.ReactNode>) => (
      <div role="dialog">
        <h2>{title}</h2>
        {children}
        <footer>{footer}</footer>
      </div>
    ),
    ConfirmDialog: ({
      title,
      children,
      confirm,
      cancel = "Cancel",
    }: Record<string, React.ReactNode>) => (
      <div role="dialog">
        <h2>{title}</h2>
        {children}
        <footer>
          <button type="button">{cancel}</button>
          <button type="button">{confirm}</button>
        </footer>
      </div>
    ),
  };
});
const { MySignInMethods, AddEmail, RemoveEmail } = await import(
  "../web/my-sign-in"
);

const discord = {
  id: "discord",
  label: "Discord",
  identity: "skater",
  removable: false,
  action: null,
} as const;
const without = {
  id: "email",
  label: "Email",
  removable: true,
  action: "add",
} as const;
const withEmail = {
  ...without,
  identity: "skater@example.com",
  action: "remove",
} as const;
const data = (methods: unknown[], canChange = true) => ({
  isPending: false,
  isError: false,
  refetch: () => undefined,
  data: { csrf: "c", methods, canChange },
});
const html = () => renderToStaticMarkup(<MySignInMethods />);
const buttonOf = (out: string, label: string) =>
  out.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? "";

describe("MySignInMethods", () => {
  it("lists the methods with who sees them and the add action", () => {
    read = data([discord, without]);
    const out = html();
    expect(out).toContain(`<h2>${SIGN_IN_METHODS_HEADING}</h2>`);
    expect(out).toContain(METHODS_WHO_SEES);
    expect(out.match(/<dt>/g)).toHaveLength(2);
    expect(out).toContain(
      '<dd class="method-value" title="skater">skater</dd>',
    );
    expect(buttonOf(out, ADD_EMAIL)).not.toContain("disabled");
    expect(out).not.toContain(`>${REMOVE}<`);
  });

  it("offers Remove beside the address", () => {
    read = data([discord, withEmail]);
    const out = html();
    expect(out).toContain(
      '<dd class="method-value" title="skater@example.com">skater@example.com</dd>',
    );
    expect(buttonOf(out, REMOVE)).not.toContain("disabled");
    expect(out).not.toContain(ADD_EMAIL);
  });

  it("gives a long address its full text and a title, and a row with no value only its action", () => {
    const long = "skater.with.a.very.long.name@example.com";
    read = data([discord, { ...withEmail, identity: long }]);
    const out = html();
    expect(out).toContain(`title="${long}">${long}</dd>`);
    expect(out.match(/class="method-value"/g)).toHaveLength(2);
    read = data([discord, without]);
    const bare = html();
    expect(bare.match(/class="method-value"/g)).toHaveLength(1);
    expect(bare).toContain('<dd class="method-action">');
  });

  it("disables both actions with their labels when the session cannot change", () => {
    for (const [method, label] of [
      [without, ADD_EMAIL],
      [withEmail, REMOVE],
    ] as const) {
      read = data([discord, method], false);
      const out = html();
      expect(buttonOf(out, label)).toContain("disabled");
      expect(out).toContain(CHANGE_NEEDS_DISCORD);
      expect(out).not.toContain(METHODS_WHO_SEES);
    }
  });

  it("renders nothing while pending and for a demo session", () => {
    read = { ...data([]), isPending: true, data: undefined };
    expect(html()).toBe("");
    read = data([], false);
    expect(html()).toBe("");
  });

  it("shows a failure with retry on error", () => {
    read = {
      isPending: false,
      isError: true,
      error: new Error("Request failed."),
      refetch: () => undefined,
    };
    const out = html();
    expect(out).toContain("Request failed.");
    expect(out).toContain("Retry");
  });
});

describe("dialogs", () => {
  it("opens on the address step", () => {
    const out = renderToStaticMarkup(<AddEmail csrf="c" onClose={() => {}} />);
    expect(out).toContain("Send code");
    expect(out).toContain('type="email"');
    expect(out).not.toContain("one-time-code");
  });

  it("confirms the removal with the address and Cancel before Remove", () => {
    const out = renderToStaticMarkup(
      <RemoveEmail csrf="c" address="skater@example.com" onClose={() => {}} />,
    );
    expect(out).toContain("Remove email?");
    expect(out).toContain("skater@example.com can no longer sign in.");
    expect(out.indexOf("Cancel")).toBeLessThan(out.indexOf(">Remove<"));
  });
});
