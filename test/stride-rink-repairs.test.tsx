import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { rinkGuide } from "../src/core/rink-guides";
import type { Plan } from "../src/mobile/model";
import { afterPacking } from "../web/apps/device/timeline";
import { surveys } from "../web/rinks/maps/surveys";
import { type Panel, Panels } from "../web/rinks/panels";
import { Walk } from "../web/rinks/plan/walk";

vi.mock("../web/shell/side", () => ({
  Task: ({ children }: { children: React.ReactNode }) => children,
}));

const panel = (open: Panel) => {
  const guide = rinkGuide("renton");
  if (!guide) throw new Error("No guide for renton");
  return renderToStaticMarkup(
    <Panels
      open={open}
      guide={guide}
      survey={surveys.renton}
      mode="drive"
      onTopic={() => {}}
      onPick={() => {}}
      onClose={() => {}}
    >
      {null}
    </Panels>,
  );
};

describe("the rink panels", () => {
  it("offers a choice of activity and checkboxes to pack", () => {
    const hockey = panel("hockey");
    expect(hockey).toContain('role="group" aria-label="Activity"');
    expect(hockey).toContain('type="checkbox"');
  });
  it("says which clock the hours are on", () => {
    expect(panel("hours")).toContain("Pacific time");
  });
});

it("starts the next walk at its start after another place is shown", () => {
  const walker = { hidden: false };
  const removed: string[] = [];
  const done = {
    style: { removeProperty: (name: string) => removed.push(name) },
  };
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const walk = new Walk({
    querySelector: (name: string) =>
      name === ".rinks-plan__walker" ? walker : done,
  } as unknown as HTMLElement);
  walk.at = 1;
  walk.reset();
  vi.unstubAllGlobals();
  expect(walk.at).toBe(0);
  expect(walker.hidden).toBe(true);
  expect(removed).toEqual(["visibility", "stroke-dasharray"]);
});

it("warns of an alarm after packing time, or after the start without one", () => {
  expect(afterPacking({ pack: 10, start: 20 } as Plan, 11)).toBe(true);
  expect(afterPacking({ start: 20 } as Plan, 20)).toBe(false);
});
