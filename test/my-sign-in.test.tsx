import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ADD_EMAIL,
  CHANGE_NEEDS_DISCORD,
  LINK_CHOICE,
  METHODS_WHO_SEES,
  REMOVE,
  SIGN_IN_METHODS_HEADING,
} from "../src/copy";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
}));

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
    isIdle: true,
    isPending: false,
    error: null,
  }),
}));
vi.mock("../web/staff-profile.css?url", () => ({ default: "/staff.css" }));
vi.mock("../web/profile-form.css?url", () => ({
  default: "/profile-form.css",
}));
vi.mock("../web/apps/home/sign-in.css?url", () => ({
  default: "/my-sign-in.css",
}));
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
const { MySignInMethods, AddEmail, RemoveEmail, appReturn } = await import(
  "../web/apps/home/sign-in"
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
  out.match(
    new RegExp(
      `<button(?:[^>]*aria-label="${label}"[^>]*>[^<]*|[^>]*>${label})</button>`,
    ),
  )?.[0] ?? "";

describe("MySignInMethods", () => {
  it("lists the methods with who sees them and the add action", () => {
    read = data([discord, without]);
    const out = html();
    expect(out).toContain(`<h2>${SIGN_IN_METHODS_HEADING}</h2>`);
    expect(out).toContain(METHODS_WHO_SEES);
    expect(out.match(/<li /g)).toHaveLength(2);
    expect(out).toContain(
      '<span class="method-value" title="skater">skater</span>',
    );
    expect(buttonOf(out, ADD_EMAIL)).not.toContain("disabled");
    expect(out).not.toContain(`>${REMOVE}<`);
  });

  it("offers Remove beside the address", () => {
    read = data([discord, withEmail]);
    const out = html();
    expect(out).toContain(
      '<span class="method-value" title="skater@example.com">skater@example.com</span>',
    );
    expect(buttonOf(out, REMOVE)).not.toContain("disabled");
    expect(out).not.toContain(ADD_EMAIL);
  });

  it("gives a long address its full text and a title, and a row with no value only its action", () => {
    const long = "skater.with.a.very.long.name@example.com";
    read = data([discord, { ...withEmail, identity: long }]);
    const out = html();
    expect(out).toContain(`title="${long}">${long}</span>`);
    expect(out.match(/class="method-value"/g)).toHaveLength(2);
    read = data([discord, without]);
    const bare = html();
    expect(bare.match(/class="method-value"/g)).toHaveLength(1);
    expect(bare).toContain(">Email<");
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

  it("links Apple and Google with a plain form post and removes them with a confirmation", () => {
    vi.stubGlobal("location", {
      origin: "https://sharpen.example",
      href: "https://sharpen.example/apps/player/profile?tab=account",
    });
    for (const [id, label] of [
      ["apple", "Apple"],
      ["google", "Google"],
    ] as const) {
      read = data([discord, { id, label, removable: true, action: "add" }]);
      const out = html();
      expect(out).toContain(
        `<form action="https://sharpen.example/auth/link/${id}" method="post">`,
      );
      expect(out).toContain('<input type="hidden" name="csrf" value="c"/>');
      expect(out).toContain(
        '<input type="hidden" name="next" value="/apps/player/profile?tab=account"/>',
      );
      expect(buttonOf(out, LINK_CHOICE)).toContain('type="submit"');
      // On its own host the post goes to the auth host, with the internal path to return to.
      vi.stubGlobal("location", {
        origin: "https://player.sharpen.here",
        href: "https://player.sharpen.here/profile?guild=1",
      });
      const hosted = html();
      // A page's policy lets a form go only to its own origin, so from here
      // the way to link is Auth's account page.
      expect(hosted).not.toContain("<form");
      expect(hosted).toContain(
        `href="https://auth.sharpen.here/?guild=1" aria-label="${LINK_CHOICE} ${label}">${LINK_CHOICE}</a>`,
      );
      vi.stubGlobal("location", {
        origin: "https://sharpen.example",
        href: "https://sharpen.example/apps/player/profile?tab=account",
      });
      expect(out).not.toContain(ADD_EMAIL);
      read = data([discord, { id, label, removable: true, action: "remove" }]);
      const linked = html();
      expect(buttonOf(linked, REMOVE)).not.toContain("disabled");
      expect(linked).not.toContain("<form");
      read = data(
        [discord, { id, label, removable: true, action: "add" }],
        false,
      );
      expect(buttonOf(html(), LINK_CHOICE)).toContain("disabled");
    }
  });

  it.each([
    [
      "/apps/gameday/team/settings?guild=1&sig=2&team=3&tab=team&side=rink%2Fabc",
      "/apps/gameday/team/settings?guild=1&sig=2&team=3",
    ],
    [
      "/apps/player/schedule?guild=1&sig=2&view=month&side=account",
      "/apps/player/settings?guild=1&sig=2",
    ],
  ])("comes back to the address the phone apps accept: %s", (from, to) => {
    expect(appReturn(new URL(from, "https://sharpen.example"))).toBe(to);
  });

  it.each(["iOS Stride", "Android Rally play"])(
    "%s only offers provider links the installed app can complete",
    (client) => {
      vi.stubGlobal("location", {
        origin: "https://sharpen.example",
        href: "https://sharpen.example/apps/player/settings",
      });
      const agent = `SharpenNative/1 ${client}`;
      vi.stubGlobal("navigator", { userAgent: `Browser ${agent}` });
      read = data([
        discord,
        { id: "apple", label: "Apple", removable: true, action: "add" },
        { id: "google", label: "Google", removable: true, action: "remove" },
        without,
      ]);
      const older = html();
      expect(older).not.toContain(">Apple<");
      expect(older).toContain(">Google<");
      expect(older).toContain(REMOVE);
      expect(older).toContain(ADD_EMAIL);
      vi.stubGlobal("navigator", {
        userAgent: `Browser SharpenAuth/2 ${agent}`,
      });
      const current = html();
      expect(current).toContain(">Apple<");
      expect(current).toContain(LINK_CHOICE);
      expect(current).not.toContain("<form");
      expect(current).not.toContain("/auth/link/");
      expect(navigate).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["iOS Stride", "/apps/player/settings"],
    ["iOS Rally", "/apps/gameday/team/settings"],
  ])("on Home, %s leads Link to the app's own Settings", (client, path) => {
    vi.stubGlobal("location", {
      origin: "https://home.sharpen.here",
      href: "https://home.sharpen.here/?guild=1&from=app&side=account",
    });
    vi.stubGlobal("navigator", {
      userAgent: `Browser SharpenAuth/2 SharpenNative/1 ${client}`,
    });
    read = data([
      discord,
      { id: "apple", label: "Apple", removable: true, action: "add" },
    ]);
    const out = html();
    const host = path.includes("player") ? "stride" : "rally";
    expect(out).toContain(
      `href="https://${host}.sharpen.here${path}?tab=account&amp;guild=1"`,
    );
    expect(out).toContain(`aria-label="${LINK_CHOICE} Apple"`);
    expect(out).not.toContain(
      `<button type="button" aria-label="${LINK_CHOICE}`,
    );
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
    expect(out).toContain("Try again");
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
    expect(out).toContain(
      "You can’t sign in with skater@example.com until you add it again.",
    );
    expect(out.indexOf("Cancel")).toBeLessThan(out.indexOf(">Remove<"));
  });
});
