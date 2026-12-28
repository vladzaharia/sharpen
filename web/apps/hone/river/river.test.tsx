import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { contrast } from "../../../../packages/ui/src/palette";
import shared from "../../../../packages/ui/src/tokens.css?raw";
import { stepList } from "../../../../src/team/coaching/steps";
import plus from "../film/plus.css?raw";
import { StepMain } from "../learn/step";
import { nextUp, stepsOf, useKept } from "./moves";
import { River } from "./river";
import css from "./river.css?raw";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("../../../../packages/ui/src", async (original) => ({
  ...(await original<typeof import("../../../../packages/ui/src")>()),
  toast,
}));
vi.mock("./river.css?url", () => ({ default: "/river.css" }));
vi.mock("../learn/step.css?url", () => ({ default: "/step.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("../replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));

type Data = Parameters<typeof stepsOf>[0]["data"];
const skater = "skater" as const;
const marks = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, 5]));
const every = marks(stepList.steps.map((step) => step.id));

function player(practice: object = {}, spot = "Center") {
  const send = vi.fn(async () => true);
  const data = {
    now: 1_800_000_000,
    next: { spot, unit: [{ name: "Reg Dunlop", position: spot, self: true }] },
    last: null,
    practice: { log: [], ...practice },
  } as unknown as Data;
  return { send, steps: stepsOf({ data, send }, skater) };
}
const ahead = () => {
  const { steps } = player();
  const row = steps.streams
    .flatMap((stream) => stream.steps)
    .find((row) => steps.before(row.step.id).length === 2);
  return row?.step.id as string;
};

function river({ steps }: ReturnType<typeof player>, open: string[]) {
  return renderToStaticMarkup(
    <River
      streams={steps.streams}
      current={steps.current}
      number="7"
      open={open}
      onOpen={() => {}}
      wide
      onStep={() => {}}
    />,
  );
}
const count = (page: string, part: string) => page.split(part).length - 1;
const main = ({ steps }: ReturnType<typeof player>, id: string) =>
  renderToStaticMarkup(
    <StepMain steps={steps} id={id} busy={false} finish={async () => true} />,
  );

describe("the river", () => {
  it("has the sweater on the step the player is on, and nowhere else", () => {
    const own = player();
    const all = own.steps.streams.map((stream) => stream.id);
    for (const open of [[], all]) {
      const page = river(own, open);
      expect(count(page, 'class="hone-river__me"')).toBe(1);
      expect(count(page, 'aria-current="step"')).toBe(open.length ? 1 : 0);
    }
    const here = river(own, all).split('aria-current="step"')[0];
    expect(here?.slice(here.lastIndexOf("data-step="))).toContain(
      `data-step="${own.steps.current}"`,
    );
  });
  it("opens the step that was pressed", () => {
    const { steps } = player();
    for (const { steps: rows } of steps.streams)
      for (const { step } of rows)
        expect(steps.card(step.id)?.step.id).toBe(step.id);
  });
  it("has nobody on it once everything is done", () => {
    const own = player({ steps: every });
    expect(own.steps.current).toBeUndefined();
    const page = river(
      own,
      own.steps.streams.map((stream) => stream.id),
    );
    expect(count(page, "hone-river__me")).toBe(0);
    expect(nextUp(own.steps, "shot-on-net")).toEqual([]);
  });
  it("leaves a focus of the other place out", () => {
    const only = stepList.steps.find(
      ({ order }) => order.defense === undefined && order.forward !== undefined,
    )?.id as string;
    const goals = { skater: only };
    expect(player({ goals }).steps.current).toBe(only);
    const { steps } = player({ goals }, "Left defense");
    expect(steps.current).not.toBe(only);
    expect(steps.find(steps.current)).toBeDefined();
  });
});

describe("the main thing to do with a step", () => {
  it("follows its state", () => {
    const own = player();
    const open = own.steps.streams
      .flatMap((stream) => stream.steps)
      .find((r) => r.state === "open" && r.step.id !== own.steps.current);
    expect(main(own, own.steps.current as string)).toContain("Done");
    expect(main(own, open?.step.id as string)).toContain("Focus on this");
    expect(main(own, ahead())).toContain("Start here");
    const id = own.steps.current as string;
    expect(main(player({ steps: marks([id]) }), id)).toContain("Not done");
  });
  it.each([
    ["Center", "forward"],
    ["Left defense", "defense"],
  ])("says where a %s plays", async (spot, place) => {
    const { send, steps } = player({}, spot);
    const id = steps.current as string;
    await steps.focus(id);
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ op: "goal", skill: "", place }),
    );
    send.mockClear();
    await steps.pick(id);
    await steps.start(id);
    await steps.reopen(id);
    await steps.finish(id);
    expect(send).toHaveBeenCalledTimes(4);
    for (const [change] of send.mock.calls as unknown as [object][])
      expect(change).toMatchObject({ place, position: skater, skill: id });
  });
  it("marks what comes before a saved focus, then the focus", async () => {
    const id = ahead();
    const { send, steps } = player({ goals: { skater: id } });
    expect(steps.current).toBe(id);
    expect(steps.find(id)?.row.state).toBe("ahead");
    await steps.finish(id);
    expect(send.mock.calls).toMatchObject([
      [{ op: "start", skill: id }],
      [{ op: "step", skill: id, done: true }],
    ]);
  });
});

describe("Done", () => {
  const undo = () => toast.mock.lastCall?.[2]?.undo as (() => void) | undefined;
  it("stops where a write is refused, and says nothing was done", async () => {
    const id = ahead();
    const { send, steps } = player({ goals: { skater: id } });
    send.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    toast.mockClear();
    expect(await steps.finish(id)).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
    send.mockClear().mockResolvedValueOnce(false);
    expect(await steps.finish(id)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
  });
  it("can be taken back", async () => {
    const id = player().steps.current as string;
    const { send, steps } = player({ goals: { skater: id } });
    await steps.finish(id);
    send.mockClear();
    undo()?.();
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls).toMatchObject([
      [{ op: "step", skill: id, done: false }, undefined, { wait: true }],
    ]);
  });
  it("leaves a step done that is only looked at again", async () => {
    const id = player().steps.current as string;
    const own = player({ goals: { skater: id }, steps: marks([id]) });
    expect(own.steps.current).toBe(id);
    expect(main(own, id)).toContain("Done");
    await own.steps.finish(id);
    own.send.mockClear();
    undo()?.();
    await vi.waitFor(() => expect(own.send).toHaveBeenCalled());
    expect(own.send.mock.calls).toMatchObject([
      [{ op: "goal", skill: id }, undefined, { wait: true }],
    ]);
    // Another one chosen in the meantime stays.
    const [call] = own.send.mock.calls as unknown as Parameters<
      Parameters<typeof stepsOf>[0]["send"]
    >[];
    const now = (goals: object) => ({ goals }) as Data["practice"];
    expect(call?.[2]?.when?.(now({}))).toBe(true);
    expect(call?.[2]?.when?.(now({ skater: "shot-on-net" }))).toBe(false);
  });
});

describe("the names on the ice", () => {
  const tokens = shared + plus;
  const token = (name: string) =>
    new RegExp(`${name}:\\s*(#[\\da-f]{6})`).exec(tokens)?.[1] as string;
  const ice = token("--rink-floor");
  const rule = (name: string) =>
    css.slice(css.lastIndexOf(`${name} {`)).split("}")[0] ?? "";
  const color = (name: string, key = "color") =>
    token(
      new RegExp(`(?:^|\\s)${key}:\\s*var\\((--[\\w-]+)`).exec(
        rule(name),
      )?.[1] as string,
    );
  const step = (state: string) => `.hone-river__step[data-state="${state}"]`;
  const shown = '.hone-river__step[data-shown]:not([data-state="here"])';
  it.each([
    ["done", color(step("done"))],
    ["ahead", color(step("ahead"))],
    ["another stream", color(".hone-river__from")],
    ["the count", color(".hone-river > ul > li[data-open]", "--dim")],
  ])("read on every ground: %s", (_, ink) => {
    for (const ground of [
      ice,
      color(shown, "background"),
      color(".hone-river__from:hover", "background"),
    ])
      expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5);
  });
});

let seen: string | undefined;
let pressed = false;
function Done({ current }: { current: string }) {
  const at = useKept({
    current,
    find: () => ({ row: { state: "done" } }) as never,
    finish: async () => true,
  });
  if (!pressed) {
    pressed = true;
    void at.finish("short-shifts");
  }
  seen = at.kept;
  return null;
}

it("does not keep a done step that is the one they are on", () => {
  const kept = (current: string) => {
    pressed = false;
    renderToStaticMarkup(<Done current={current} />);
    return seen;
  };
  expect(kept("covered-change")).toBe("short-shifts");
  expect(kept("short-shifts")).toBeUndefined();
});
