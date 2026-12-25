import { type ReactNode, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

type At = { pathname: string; state: { linking?: true } };
const router = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://stride.sharpen.here/settings"));
  return { location: undefined as unknown };
});

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
  useRouter: () => ({}),
  useSearch: () => ({}),
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select(router),
}));
vi.mock("../apps/player/next", () => ({ HomePage: () => "stays" }));
vi.mock("../workspace", async (original) => ({
  ...(await original<typeof import("../workspace")>()),
  useWorkspace: () => ({ guild: "g" }),
}));

const { SettingsPage } = await import("../apps/player/settings");
const { Settings, ToSide } = await import("../apps/gameday/settings");

/** One mounted page, drawn again for each address the router names. */
function Drawn({
  addresses,
  draw,
}: {
  addresses: At[];
  draw: () => ReactNode;
}) {
  const [step, setStep] = useState(0);
  router.location = addresses[step];
  const page = draw();
  if (step < addresses.length - 1) setStep(step + 1);
  return page;
}

const linking: At = {
  pathname: "/apps/player/settings",
  state: { linking: true },
};
const next: At = { pathname: "/apps/player/schedule", state: {} };

describe("the old settings address while a sign-in is linked", () => {
  it("stays as drawn while the router is on its way to another page", () => {
    const page = <Drawn addresses={[linking, next]} draw={SettingsPage} />;
    expect(renderToStaticMarkup(page)).toBe("stays");
  });

  it("does not move Rally's settings on either", () => {
    const rally = { ...linking, pathname: "/apps/gameday/team/settings" };
    let page: ReturnType<typeof Settings> = null;
    const draw = () => {
      page = Settings();
      return null;
    };
    renderToStaticMarkup(<Drawn addresses={[rally, next]} draw={draw} />);
    expect(page).not.toBeNull();
    expect(page).not.toHaveProperty("type", ToSide);
  });
});
