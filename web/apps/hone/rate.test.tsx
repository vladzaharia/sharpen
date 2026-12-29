import postcss from "postcss";
import { renderToStaticMarkup as html } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REASONS, type Reason } from "../../../src/team/coaching/rating-types";
import { ApiError } from "../../client";
import {
  Ask,
  awaySide,
  type Change,
  createRatings,
  forgetDrafts,
  Question,
  Rate,
  type Rating,
  readerOf,
} from "./rate";
import css from "./rate.css?raw";

const said = vi.hoisted(() => ({
  toast: vi.fn(),
  clear: vi.fn(),
  popover: vi.fn(),
  on: true,
}));
vi.mock("./rate.css?url", () => ({ default: "/rate.css" }));
vi.mock("./mark.css?url", () => ({ default: "/mark.css" }));
vi.mock("./film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../../offline/signal", () => ({
  useSignal: () => ({ on: said.on }),
}));
vi.mock("../../../packages/ui/src/toast", async (original) => ({
  ...(await original<object>()),
  toast: said.toast,
  clearToasts: said.clear,
}));
vi.mock("../../../packages/ui/src/popups", async (original) => ({
  ...(await original<object>()),
  Popover: (props: object) => {
    said.popover(props);
    return null;
  },
}));

/** A server whose answers come when the test says so. */
function server() {
  const sent: Change[] = [];
  const waiting: ((answer: boolean | Error) => void)[] = [];
  return {
    sent,
    send: (change: Change) => {
      sent.push(change);
      return new Promise<boolean>((done, fail) => {
        waiting.push((answer) =>
          answer instanceof Error ? fail(answer) : done(answer),
        );
      });
    },
    async answer(answer: boolean | Error = true) {
      waiting.shift()?.(answer);
      await later();
    },
  };
}
/** test/setup.ts stops the clock. */
const later = () => vi.advanceTimersByTimeAsync(0);

function at(value?: Rating, key = "play:a") {
  const store = createRatings();
  store.at(key);
  // One read stays the same one until a test names another.
  const see = (seen = value, on = key, from: unknown = "first") =>
    store.read(on, seen, from);
  see();
  return { store, see, host: server() };
}
const tryAgain = () => said.toast.mock.lastCall?.[2].action.run();

beforeEach(() => {
  said.on = true;
  said.toast.mockClear();
  said.popover.mockClear();
});

describe("A thumb", () => {
  it("is sent and shown at the tap, before anything is asked", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "up", host.send);
    expect(see()).toMatchObject({ rating: { verdict: "up" }, open: true });
    await later();
    expect(host.sent).toEqual([{ verdict: "up", reason: null }]);
    await host.answer();
    expect(see()).toMatchObject({ rating: { verdict: "up" }, open: true });
    expect(said.toast).not.toHaveBeenCalled();
  });

  it("is taken back by the same thumb, and nothing is asked", async () => {
    const { store, see, host } = at({ verdict: "down", reason: "notMe" });
    store.thumb("play:a", "down", host.send);
    expect(see()).toMatchObject({ rating: undefined, open: false });
    await host.answer();
    expect(host.sent).toEqual([{ verdict: null }]);
    expect(see().rating).toBeUndefined();
  });

  it("changes to the other one, asks again and drops the reason", async () => {
    const { store, see, host } = at({ verdict: "down", reason: "notMe" });
    store.thumb("play:a", "up", host.send);
    expect(see()).toMatchObject({ rating: { verdict: "up" }, open: true });
    expect(see().rating?.reason).toBeUndefined();
    store.thumb("play:a", "down", host.send);
    expect(see()).toMatchObject({ rating: { verdict: "down" }, open: true });
    expect(see().rating?.reason).toBeUndefined();
    await later();
    await host.answer();
    await host.answer();
    expect(host.sent).toEqual([
      { verdict: "up", reason: null },
      { verdict: "down" },
    ]);
  });

  it("is not asked about again on return", () => {
    expect(at({ verdict: "up" }).see().open).toBe(false);
  });

  it.each([
    ["a refusal", false, "Couldn’t save rating"],
    ["no answer", new TypeError("No answer."), "Couldn’t save rating"],
    ["the server’s own words", new ApiError("Ask later.", 409), "Ask later."],
  ])("goes back on %s, with Try again", async (_, answer, words) => {
    const { store, see, host } = at();
    store.thumb("play:a", "up", host.send);
    await later();
    await host.answer(answer);
    expect(see()).toMatchObject({ rating: undefined, open: false });
    expect(said.toast).toHaveBeenCalledWith(words, "error", expect.anything());
    tryAgain();
    expect(see()).toMatchObject({ rating: { verdict: "up" }, open: true });
    await later();
    expect(host.sent[1]).toEqual(host.sent[0]);
  });

  it("ends as seen after a quick double tap, one write after the other", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "up", host.send);
    store.thumb("play:a", "up", host.send);
    expect(see()).toMatchObject({ rating: undefined, open: false });
    await later();
    expect(host.sent).toHaveLength(1);
    await host.answer();
    expect(host.sent[1]).toEqual({ verdict: null });
    expect(see().rating).toBeUndefined();
    await host.answer();
    expect(see().rating).toBeUndefined();
  });

  it("says nothing of a write that a later one has replaced", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "up", host.send);
    store.thumb("play:a", "down", host.send);
    await later();
    await host.answer(false);
    await host.answer();
    expect(see()).toMatchObject({ rating: { verdict: "down" }, open: true });
    expect(said.toast).not.toHaveBeenCalled();
  });

  it("takes a newer read from the server, not a stale one", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "up", host.send);
    await later();
    await host.answer();
    expect(see(undefined).rating).toEqual({ verdict: "up" });
    const down = { verdict: "down" } as const;
    expect(see(down, "play:a", "second").rating).toEqual(down);
  });

  it("is gone once the page reads that it was taken back elsewhere", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "up", host.send);
    await later();
    await host.answer();
    expect(see(undefined, "play:a", "second").rating).toBeUndefined();
    // A read that comes during a write does not hide it.
    store.thumb("play:a", "down", host.send);
    expect(see(undefined, "play:a", "third").rating).toEqual({
      verdict: "down",
    });
  });
});

describe("A reason", () => {
  const rated = { verdict: "down" } as const;

  it("saves at its tap, replaces another, and is taken back", async () => {
    const { store, see, host } = at(rated);
    store.reason("play:a", "notMe", host.send);
    expect(see().rating).toEqual({ verdict: "down", reason: "notMe" });
    store.reason("play:a", "notUseful", host.send);
    expect(see().rating).toEqual({ verdict: "down", reason: "notUseful" });
    store.reason("play:a", null, host.send);
    expect(see().rating).toEqual({ verdict: "down" });
    for (let n = 0; n < 3; n++) {
      await later();
      await host.answer();
    }
    expect(host.sent).toEqual([
      { verdict: "down", reason: "notMe" },
      { verdict: "down", reason: "notUseful" },
      { verdict: "down", reason: null },
    ]);
    expect(see().rating).toEqual({ verdict: "down" });
    expect(said.toast).not.toHaveBeenCalled();
  });

  it("goes back on a refusal, and the popover stays", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "down", host.send);
    await later();
    await host.answer();
    store.reason("play:a", "notMe", host.send);
    await later();
    await host.answer(false);
    expect(see()).toMatchObject({ rating: { verdict: "down" }, open: true });
    expect(see().rating?.reason).toBeUndefined();
    expect(said.toast).toHaveBeenCalled();
  });

  it("ends as seen after down, a chip, another chip and close", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "down", host.send);
    store.reason("play:a", "notMe", host.send);
    store.reason("play:a", "didntHappen", host.send);
    store.close();
    for (let n = 0; n < 3; n++) {
      await later();
      await host.answer();
    }
    expect(host.sent.at(-1)).toEqual({
      verdict: "down",
      reason: "didntHappen",
    });
    expect(see()).toMatchObject({
      rating: { verdict: "down", reason: "didntHappen" },
      open: false,
    });
  });

  it("is one of its kind’s own, or one of the fewer a page names", () => {
    const words = (reasons: readonly Reason[]) =>
      [
        ...html(
          <Question
            reasons={reasons}
            rating={{ verdict: "down" }}
            on
            saving={false}
            words=""
            onWords={() => {}}
            onReason={() => {}}
            onSave={() => {}}
            onClose={() => {}}
          />,
        ).matchAll(/ui-chips__chip[^>]*>(?:<[^>]*>)*([^<]+)/g),
      ].map((chip) => chip[1]);
    const facts = ["Not me", "Didn’t happen", "Not useful"];
    for (const kind of ["play", "review"] as const)
      expect(words(REASONS[kind])).toEqual(facts);
    expect(words(REASONS.habit)).toEqual(["Wrong team", ...facts.slice(1)]);
    expect(words(REASONS.lineup)).toEqual(["Wrong position", "Not useful"]);
    expect(words(REASONS.step)).toEqual(["Not useful"]);
  });
});

describe("A comment", () => {
  it("is sent alone, closes and says so", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "down", host.send);
    store.comment("play:a", `  ${"x".repeat(400)}  `, host.send);
    expect(see()).toMatchObject({ open: true, saving: true });
    await later();
    await host.answer();
    await host.answer();
    expect(host.sent[1]).toEqual({
      verdict: "down",
      comment: "x".repeat(300),
    });
    expect(see()).toMatchObject({ open: false, saving: false });
    expect(said.toast).toHaveBeenCalledWith(
      "Comment saved",
      "success",
      expect.anything(),
    );
  });

  it("keeps its words in the popover when refused", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "up", host.send);
    await later();
    await host.answer();
    store.comment("play:a", "Good clip", host.send);
    await later();
    await host.answer(false);
    expect(see()).toMatchObject({ open: true, saving: false });
    expect(said.toast.mock.lastCall?.[0]).toBe("Couldn’t save comment");
    tryAgain();
    await later();
    expect(host.sent[2]).toEqual({ verdict: "up", comment: "Good clip" });
  });

  it("does not close a popover opened since", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "up", host.send);
    store.comment("play:a", "Good", host.send);
    store.thumb("play:a", "down", host.send);
    for (let n = 0; n < 3; n++) {
      await later();
      await host.answer();
    }
    expect(see().open).toBe(true);
  });

  it("is not sent without a word", () => {
    const { store, host } = at({ verdict: "up" });
    store.comment("play:a", "  \n ", host.send);
    expect(host.sent).toEqual([]);
  });
});

describe("A session that is over", () => {
  const over = new ApiError("Sign in first.", 401);
  const open = vi.fn();
  beforeEach(() => {
    open.mockClear();
    said.clear.mockClear();
    vi.stubGlobal("open", open);
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("location", new URL("https://hone.sharpen.here/g/1?team=t"));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("leads to sign in, and the words wait in the question", async () => {
    const { store, see, host } = at({ verdict: "down" });
    store.thumb("play:a", "up", host.send);
    await later();
    await host.answer();
    store.type("Good clip");
    store.comment("play:a", see().words, host.send);
    await later();
    await host.answer(over);
    const [words, tone, { scope, action }] = said.toast.mock.lastCall ?? [];
    expect([words, tone, action.label]).toEqual([
      "Session expired",
      "error",
      "Sign in",
    ]);
    // The press on the notice is one outside the popover.
    store.close();
    action.run();
    expect(open).toHaveBeenCalledOnce();
    const [to, where] = open.mock.lastCall ?? [];
    expect(decodeURIComponent(String(to))).toBe(
      "https://auth.sharpen.here/?next=/g/1?team=t",
    );
    expect(where).toBe("_blank");
    expect(see()).toMatchObject({ open: true, words: "Good clip" });
    said.clear.mockClear();
    dispatchEvent(new Event("focus"));
    expect(said.clear).toHaveBeenCalledWith(scope);
  });

  it("keeps the words of a thumb that was not saved for its next tap", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "down", host.send);
    store.type("Not my line");
    await later();
    await host.answer(over);
    expect(see()).toMatchObject({ open: false, rating: undefined });
    said.toast.mock.lastCall?.[2].action.run();
    expect(see().open).toBe(false);
    store.thumb("play:a", "down", host.send);
    expect(see()).toMatchObject({ open: true, words: "Not my line" });
  });
});

describe("A review that gets other words", () => {
  const [old, next] = ["1", "2"].map((n) => `review:review:all.me.skater.${n}`);
  const asking = async (words: string) => {
    const page = at(undefined, old);
    page.store.thumb(old as string, "down", page.host.send);
    await later();
    await page.host.answer();
    page.store.type(words);
    return page;
  };

  it("leaves the question open with the words about the old one", async () => {
    const { store, see, host } = await asking("Wrong shift");
    // Before the page has said so and after, so it is never taken down between.
    expect(see(undefined, next)).toMatchObject({ open: true, about: old });
    store.at(next as string);
    expect(see(undefined, next)).toMatchObject({
      ...{ open: true, about: old, words: "Wrong shift" },
      ...{ rating: undefined, asked: { verdict: "down" } },
    });
    // A thumb on the new one takes them along.
    store.thumb(next as string, "down", host.send);
    expect(see(undefined, next)).toMatchObject({
      ...{ open: true, about: next, words: "Wrong shift" },
    });
  });

  it("closes a question nobody wrote in", async () => {
    const { store, see } = await asking("  ");
    store.at(next as string);
    expect(see(undefined, next)).toMatchObject({ open: false, words: "" });
  });

  it("says so when the server no longer has the old one, and keeps the words", async () => {
    const { store, see, host } = await asking("Wrong shift");
    store.comment(old as string, "Wrong shift", host.send);
    await later();
    await host.answer(new ApiError("Unavailable.", 404));
    const [words, , options] = said.toast.mock.lastCall ?? [];
    expect(words).toBe("This review has changed. Rate it again");
    // The same write can never be taken.
    expect(options.action).toBeUndefined();
    expect(see(undefined, old)).toMatchObject({
      ...{ open: true, saving: false, words: "Wrong shift" },
    });
  });

  it("closes once a comment that was under way is saved", async () => {
    const { store, see, host } = await asking("Wrong shift");
    store.comment(old as string, "Wrong shift", host.send);
    store.at(next as string);
    expect(see(undefined, next)).toMatchObject({ open: true, saving: true });
    await later();
    await host.answer();
    expect(see(undefined, next)).toMatchObject({ open: false, words: "" });
  });

  it("drops the saved words from a question a thumb has moved on", async () => {
    const { store, see, host } = await asking("Wrong shift");
    store.comment(old as string, "Wrong shift", host.send);
    store.at(next as string);
    see(undefined, next);
    store.thumb(next as string, "down", host.send);
    await later();
    await host.answer();
    await later();
    await host.answer();
    expect(see(undefined, next)).toMatchObject({
      ...{ open: true, about: next, words: "" },
    });
  });

  it("does not hold for the words about a play", async () => {
    const { store, see, host } = at();
    store.thumb("play:a", "down", host.send);
    store.type("Wrong shift");
    store.at("play:b");
    expect(see(undefined, "play:b")).toMatchObject({ open: false, words: "" });
  });
});

describe("Words typed and not saved", () => {
  /** The same answer on a page drawn anew. */
  const again = (reader: string, key: string, value?: Rating) => {
    const store = createRatings(reader);
    store.at(key);
    store.read(key, value, "new");
    store.show();
    return store.read(key, value, "new");
  };
  const typed = async (reader: string, key = "play:a") => {
    const store = createRatings(reader);
    const host = server();
    store.at(key);
    store.read(key, undefined, "first");
    store.thumb(key, "down", host.send);
    await later();
    await host.answer();
    store.type("Wrong shift");
    return { store, host };
  };
  const down: Rating = { verdict: "down" };

  it("are found again by their reader alone", async () => {
    await typed("g:p1:t");
    expect(again("g:p2:t", "play:a", down)).toMatchObject({ words: "" });
    expect(again("g:p1:t", "play:a", down)).toMatchObject({
      ...{ open: true, words: "Wrong shift", asked: down },
    });
  });

  it("stay with their team, also where the answer has the same key", async () => {
    const mine = "review:all.me";
    await typed(readerOf("g", "a", "p7") as string, mine);
    forgetDrafts("g", "p7");
    const other = again(readerOf("g", "b", "p7") as string, mine, down);
    expect(other).toMatchObject({ open: false, words: "" });
    expect(again(readerOf("g", "a", "p7") as string, mine, down).words).toBe(
      "Wrong shift",
    );
  });

  it("are not kept where the page does not say who reads", async () => {
    expect(readerOf("g", "a")).toBeUndefined();
    const store = createRatings(readerOf("g", "a"));
    const host = server();
    store.at("play:n");
    store.read("play:n", undefined, "first");
    store.thumb("play:n", "down", host.send);
    await later();
    await host.answer();
    store.type("Wrong shift");
    const next = createRatings(readerOf("g", "a"));
    next.at("play:n");
    expect(next.read("play:n", down, "new")).toMatchObject({
      ...{ words: "", unseen: false },
    });
  });

  it("are asked about only once their thumbs are on screen", async () => {
    await typed("g:p9:t");
    const store = createRatings("g:p9:t");
    store.at("play:a");
    expect(store.read("play:a", down, "new")).toMatchObject({
      ...{ open: false, unseen: true },
    });
    store.show();
    expect(store.read("play:a", down, "new").open).toBe(true);
  });

  it("go when another reader of the server comes", async () => {
    await typed("g:p3:t");
    forgetDrafts("other", "p4");
    expect(again("g:p3:t", "play:a", down).words).toBe("Wrong shift");
    forgetDrafts("g", "p4");
    expect(again("g:p3:t", "play:a", down).words).toBe("");
  });

  it("go when the question is dismissed, not when the screen turns", async () => {
    const { store } = await typed("g:p5:t");
    store.close(false);
    expect(again("g:p5:t", "play:a", down).words).toBe("Wrong shift");
    store.thumb("play:a", "down", async () => true);
    store.thumb("play:a", "down", async () => true);
    store.type("Wrong shift");
    store.close();
    expect(again("g:p5:t", "play:a", down).words).toBe("");
  });

  it("go once they are saved, also after the page has gone", async () => {
    const { store, host } = await typed("g:p6:t");
    store.comment("play:a", "Wrong shift", host.send);
    await later();
    await host.answer();
    expect(again("g:p6:t", "play:a", down).words).toBe("");
  });

  it("stay through a refused save", async () => {
    const { store, host } = await typed("g:p7:t");
    store.comment("play:a", "Wrong shift", host.send);
    await later();
    await host.answer(new ApiError("Sign in first.", 401));
    expect(again("g:p7:t", "play:a", down).words).toBe("Wrong shift");
  });

  it("wait for a thumb where the review has changed meanwhile", async () => {
    const [old, next] = ["1", "2"].map((n) => `review:review:all.me.x.${n}`);
    await typed("g:p8:t", old);
    expect(again("g:p8:t", next as string)).toMatchObject({
      ...{ open: true, about: old, words: "Wrong shift", asked: down },
    });
  });
});

describe("Another answer in the same place", () => {
  it("closes the popover and shows its own state", async () => {
    const { store, see, host } = at();
    const other = server();
    store.thumb("play:a", "up", host.send);
    store.thumb("play:a", "down", host.send);
    store.at("play:b");
    expect(see({ verdict: "up" }, "play:b")).toMatchObject({
      rating: { verdict: "up" },
      open: false,
    });
    store.thumb("play:b", "down", other.send);
    await later();
    await host.answer();
    await host.answer(false);
    expect(other.sent).toHaveLength(1);
    // What failed belongs to the first answer, and opens nothing here.
    tryAgain();
    expect(see({ verdict: "up" }, "play:b")).toMatchObject({
      rating: { verdict: "down" },
      open: true,
    });
    store.at("play:a");
    expect(see(undefined).open).toBe(false);
  });
});

describe("What is drawn", () => {
  const send = async () => true;
  const thumbs = (value?: Rating) =>
    html(
      <Rate kind="play" subject="a" value={value} read="first" send={send} />,
    );

  it("is two named thumbs that say which is chosen", () => {
    const page = thumbs({ verdict: "down" });
    expect(page).toContain('aria-label="Helpful"');
    expect(page).toContain('aria-label="Not helpful"');
    expect(page.match(/aria-pressed="(true|false)"/g)).toEqual([
      'aria-pressed="false"',
      'aria-pressed="true"',
    ]);
    expect(page).not.toContain("disabled");
    expect(said.popover).not.toHaveBeenCalled();
  });

  it("cannot be pressed without a signal", () => {
    said.on = false;
    expect(thumbs().match(/disabled=""/g)).toHaveLength(2);
  });

  const question = (verdict: "up" | "down", more?: object) =>
    html(
      <Question
        reasons={REASONS.play}
        rating={{ verdict }}
        on
        saving={false}
        words=""
        onWords={() => {}}
        onReason={() => {}}
        onSave={() => {}}
        onClose={() => {}}
        {...more}
      />,
    );

  it("asks by the verdict, with reasons after down only", () => {
    const up = question("up");
    expect(up).toContain("What helped?");
    expect(up).not.toContain("Not useful");
    const down = question("down");
    expect(down).toContain("What was off?");
    expect(down).toContain("Not useful");
    expect(down).toContain('aria-label="Close"');
    expect(down).toContain("Your team never sees this.");
  });

  it("holds 300 characters and saves only words", () => {
    const page = question("down");
    expect(page).toMatch(/<textarea[^>]*maxLength="300"/i);
    expect(page).toMatch(/<button[^>]*disabled=""[^>]*>Save</);
  });

  it("leaves words about a review that has changed only to copy", () => {
    for (const bar of [true, false]) {
      const page = question("down", {
        ...{ bar, changed: true, words: "Wrong shift" },
      });
      expect(page).toMatch(/<textarea[^>]*readOnly=""[^>]*>Wrong shift</i);
      expect(page).toMatch(
        /<p(?![^>]*sr-only)[^>]*>This review has changed\. Rate it again</,
      );
      expect(page).toMatch(/<button[^>]*disabled=""[^>]*>Save</);
      expect(page).not.toContain("ui-chips");
    }
  });

  it("offers no reason for a changed review while words are saved", () => {
    const page = question("down", {
      ...{ changed: true, saving: true, words: "Wrong shift" },
    });
    expect(page).not.toContain("ui-chips");
    expect(page).not.toContain("This review has changed");
  });

  it("is a bar on a phone that dims nothing and holds nobody", () => {
    const page = html(
      <Ask
        wide={false}
        label="What was off?"
        anchor={{ current: null }}
        back={{ current: null }}
        onClose={() => {}}
      >
        <textarea />
      </Ask>,
    );
    expect(page).toContain('role="dialog" aria-label="What was off?"');
    expect(page).not.toMatch(/backdrop|aria-modal|inert|autofocus/i);
    expect(said.popover).not.toHaveBeenCalled();
  });

  it("names who reads it in the bar's one line", () => {
    const page = question("down", { bar: true });
    expect(page).toMatch(/<textarea[^>]*rows="1"/);
    expect(page).toMatch(
      /<textarea[^>]*placeholder="Your team never sees this\."/,
    );
    expect(page).toMatch(/aria-describedby="[^"]+"/);
  });

  it("stands where it lies on no picture", () => {
    const view = { width: 1440, height: 900 };
    const size = { width: 320, height: 220 };
    const thumbs = { left: 1200, right: 1292, top: 400, bottom: 444 };
    expect(awaySide(thumbs, [], size, view)).toBe("bottom");
    // No room under the thumbs at the foot of the window.
    expect(awaySide({ ...thumbs, top: 840, bottom: 884 }, [], size, view)).toBe(
      "top",
    );
    // The film above the thumbs, then beside them as well.
    const above = { left: 1200, right: 1440, top: 0, bottom: 390 };
    expect(awaySide(thumbs, [above], size, view)).toBe("bottom");
    const under = { left: 1200, right: 1440, top: 450, bottom: 900 };
    expect(awaySide(thumbs, [above, under], size, view)).toBe("left");
    // No room over the thumbs at the top of the window.
    expect(awaySide({ ...thumbs, top: 20, bottom: 64 }, [], size, view)).toBe(
      "bottom",
    );
  });

  it("never takes the focus into the text by itself", () => {
    html(
      <Ask
        wide
        label="What was off?"
        anchor={{ current: null }}
        back={{ current: null }}
        onClose={() => {}}
      >
        <textarea />
      </Ask>,
    );
    const given = said.popover.mock.lastCall?.[0];
    expect(given).toMatchObject({ side: "bottom", align: "end", open: true });
    // The popover itself takes it, never something inside.
    expect(given.initialFocus).toEqual({ current: null });
  });

  it("moves only for those who have not asked for less", () => {
    const moving: string[] = [];
    postcss.parse(css).walkDecls(/^(animation|transition)/, (decl) => {
      let node = decl.parent as postcss.Container | undefined;
      while (node && !(node as postcss.AtRule).params?.includes("motion"))
        node = node.parent as postcss.Container | undefined;
      moving.push((node as postcss.AtRule | undefined)?.params ?? "always");
    });
    expect(moving.length).toBeGreaterThan(0);
    expect(new Set(moving)).toEqual(
      new Set(["(prefers-reduced-motion: no-preference)"]),
    );
  });
});
