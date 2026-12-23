import { createBrowserHistory } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import {
  type Close,
  leave,
  shellHistory,
  whenHere,
} from "../web/shell/history";

type Entry = { path: string; state: unknown };

/** A browser whose traversals run only when the test says so, one at a time, like the real one. */
class FakeWindow {
  entries: Entry[] = [{ path: "/home", state: null }];
  index = 0;
  drawn = false;
  /** Traversals under way. */
  queue: (() => number)[] = [];
  listeners = new Set<() => unknown>();
  history = {
    pushState: (state: unknown, _: string, path: string) => {
      this.entries.length = this.index + 1;
      this.entries.push({ path, state: structuredClone(state) });
      this.index++;
    },
    replaceState: (state: unknown, _: string, path?: string) => {
      const kept = this.entries[this.index]?.path ?? "/";
      this.entries[this.index] = {
        path: path ?? kept,
        state: structuredClone(state),
      };
    },
    go: (delta: number) => void this.queue.push(() => delta),
  };
  /** Leads to the entry that lies there now, wherever another step leads first. */
  goExactly(delta: number) {
    const to = this.index + delta;
    this.queue.push(() => to - this.index);
  }
  /** A plain `#main` link: a new entry without state, or the same one again. */
  follow(hash: string) {
    const { pathname, search } = this.location;
    const path = pathname + search + hash;
    if (path !== this.entries[this.index]?.path) {
      this.entries.length = ++this.index;
    }
    this.entries[this.index] = { path, state: null };
    for (const listener of [...this.listeners]) listener();
  }
  constructor() {
    const top = () => this.entries[this.index];
    Object.defineProperties(this.history, {
      state: { get: () => top()?.state },
      length: { get: () => this.entries.length },
    });
  }
  get location() {
    const { pathname, search, hash, href } = new URL(
      this.entries[this.index]?.path ?? "/",
      "https://app.example",
    );
    return { pathname, search, hash, href };
  }
  addEventListener(type: string, listener: () => unknown) {
    if (type === "popstate") this.listeners.add(listener);
  }
  removeEventListener(_: string, listener: () => unknown) {
    this.listeners.delete(listener);
  }
}

const tick = async () => {
  for (let n = 0; n < 12; n++) await Promise.resolve();
};

function start(win = new FakeWindow(), load = true, exact = false) {
  let time = 0;
  const timers = new Set<() => void>();
  const held: (() => void)[] = [];
  const page = { draws: load, leaves: false };
  const history = shellHistory(createBrowserHistory({ window: win }), {
    go: (delta) => (exact ? win.goExactly(delta) : win.history.go(delta)),
    exact,
    drawn: () => win.drawn,
    now: () => time,
    whenHere(then) {
      if (page.leaves) held.push(then);
      else then();
    },
    stateless: () => win.entries[win.index]?.state === null,
    stamp: (state) => win.history.replaceState(state, ""),
    wait(_, then) {
      timers.add(then);
      return () => timers.delete(then);
    },
  });
  /** What the router is told. */
  const loads: string[] = [];
  const arrive = () => history.arrived(history.location.state.__TSR_key);
  history.subscribe(({ location, action }) => {
    loads.push(`${action.type} ${location.href}`);
    if (page.draws) arrive();
  });
  if (load) arrive();
  /** One traversal lands. */
  const land = async (after = 5) => {
    const step = win.queue.shift();
    if (!step) throw new Error("nothing is under way");
    const delta = step();
    time += after;
    const to = win.index + delta;
    if (to >= 0 && to < win.entries.length && delta) {
      win.index = to;
      for (const listener of [...win.listeners]) listener();
    }
    await tick();
  };
  const settle = async () => {
    await tick();
    for (let n = 0; win.queue.length; n++) {
      if (n > 20) throw new Error("it never comes to rest");
      await land();
    }
    time += 400;
  };
  /** A layer like the ones of the app: closing it, by Back or by itself, releases it. */
  const layer = (name: string, closed: string[] = []) => {
    let release: (() => void) | undefined;
    const close: Close = () => {
      closed.push(name);
      release?.();
    };
    release = history.openLayer(close);
    return { close: () => release?.(), closed };
  };
  const press = () => win.history.go(-1);
  const open = async (name: string, closed?: string[]) => {
    const made = layer(name, closed);
    await settle();
    return made;
  };
  return {
    win,
    history,
    loads,
    page,
    arrive,
    land,
    settle,
    layer,
    open,
    press,
    stay: () => {
      page.leaves = false;
      for (const then of held.splice(0)) then();
    },
    giveUp: async () => {
      for (const then of [...timers]) {
        timers.delete(then);
        then();
      }
      await tick();
    },
    /** The entries as far as they can be told apart, the one shown in brackets. */
    trail: () =>
      win.entries.map(({ path, state }, index) => {
        const ids =
          (state as { layers?: { ids: string[] } } | null)?.layers?.ids ?? [];
        const text = `${path}${"+".repeat(ids.length)}`;
        return index === win.index ? `[${text}]` : text;
      }),
  };
}

async function onGame(exact = false) {
  const app = start(undefined, true, exact);
  app.history.push("/game", {});
  await app.settle();
  app.loads.length = 0;
  return app;
}

describe("one layer", () => {
  it("has an entry the router never hears of", async () => {
    const app = await onGame();
    const { key } = app.history.location.state;
    const index = app.history.location.state.__TSR_index;
    await app.open("sheet");
    expect(app.trail()).toEqual(["/home", "/game", "[/game+]"]);
    expect(app.history.location.state).toMatchObject({
      key,
      __TSR_index: index,
    });
    expect(app.history.location.state.layers).toBeUndefined();
    expect(app.loads).toEqual([]);
  });
  it("closes on Back, and a second Back leaves the page", async () => {
    const app = await onGame();
    const { closed } = await app.open("sheet");
    app.press();
    await app.settle();
    expect(closed).toEqual(["sheet"]);
    expect(app.trail().slice(0, 2)).toEqual(["/home", "[/game]"]);
    expect(app.loads).toEqual([]);
    app.press();
    await app.settle();
    expect(app.trail()[0]).toBe("[/home]");
    expect(app.loads).toEqual(["BACK /home"]);
  });
  it("goes back when it closes by itself", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    sheet.close();
    await app.settle();
    expect(sheet.closed).toEqual([]);
    expect(app.trail()[1]).toBe("[/game]");
    expect(app.loads).toEqual([]);
  });
  it("does not step back while the browser leaves the app", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    app.page.leaves = true;
    sheet.close();
    await tick();
    expect(app.win.queue).toEqual([]);
    app.stay();
    await app.settle();
    expect(app.trail()[1]).toBe("[/game]");
  });
  it("leaves nothing when it opens and closes in one task", async () => {
    const app = await onGame();
    app.layer("sheet").close();
    await app.settle();
    expect(app.trail()).toEqual(["/home", "[/game]"]);
  });
  it("gives its entry to the one that takes its place", async () => {
    const app = await onGame();
    const menu = await app.open("menu");
    menu.close();
    const closed: string[] = [];
    await app.open("sheet", closed);
    expect(app.trail()).toEqual(["/home", "/game", "[/game+]"]);
    app.press();
    await app.settle();
    expect(closed).toEqual(["sheet"]);
    expect(app.trail()[1]).toBe("[/game]");
  });
  it("returns to its own entry when it is busy, and writes no new one", async () => {
    const app = await onGame();
    const close = vi.fn(() => false);
    app.history.openLayer(close);
    await app.settle();
    const pushed = vi.spyOn(app.win.entries, "push");
    for (let times = 1; times < 4; times++) {
      app.press();
      await app.settle();
      expect(close).toHaveBeenCalledTimes(times);
      expect(app.trail()).toEqual(["/home", "/game", "[/game+]"]);
    }
    expect(pushed).not.toHaveBeenCalled();
  });
  it("holds a long step back at the layer that is busy", async () => {
    const app = await onGame();
    app.history.openLayer(() => false);
    await app.settle();
    const { closed } = await app.open("menu");
    app.win.history.go(-2);
    await app.settle();
    expect(closed).toEqual(["menu"]);
    expect(app.trail()).toEqual(["/home", "/game", "[/game+]", "/game++"]);
  });
});

describe("a page while a layer is open", () => {
  it("takes the layer's entry when the handler closes, then navigates", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    app.history.push("/lineup", {});
    sheet.close();
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/lineup]"]);
    expect(app.loads).toEqual(["PUSH /lineup"]);
    app.press();
    await app.settle();
    expect(app.loads).toEqual(["PUSH /lineup", "BACK /game"]);
  });
  it("waits for a Back that is under way", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    sheet.close();
    await tick();
    app.history.push("/lineup", {});
    app.history.push("/players", {});
    expect(app.loads).toEqual([]);
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "/lineup", "[/players]"]);
    expect(app.loads).toEqual(["PUSH /lineup", "PUSH /players"]);
  });
  it("leaves no entry of two layers behind", async () => {
    const app = await onGame();
    await app.open("sheet");
    await app.open("confirm");
    app.history.push("/lineup", {});
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/lineup]"]);
    expect(app.loads).toEqual(["PUSH /lineup"]);
  });
  it("lets a layer that stays belong to the new page", async () => {
    const app = await onGame();
    const { closed } = await app.open("details");
    app.history.push("/game?player=8", {});
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/game?player=8]"]);
    app.press();
    await app.settle();
    expect(closed).toEqual([]);
    expect(app.loads.at(-1)).toBe("BACK /game");
  });
  it("gives no entry of its own to a layer that comes with its page", async () => {
    const app = await onGame();
    app.page.draws = false;
    app.history.push("/game?player=8", {});
    const details = app.layer("details");
    await app.settle();
    app.arrive();
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/game?player=8]"]);
    details.close();
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/game?player=8]"]);
  });
  it("replaces the page and not the layer when the page goes", async () => {
    const app = await onGame();
    await app.open("sheet");
    app.history.replace("/games", {});
    await app.settle();
    expect(app.trail().slice(0, 2)).toEqual(["/home", "[/games]"]);
    expect(app.loads).toEqual(["REPLACE /games"]);
  });
  it.each(["Back", "its own button", "Back after two"])(
    "keeps a new filter when the sheet over it closes by %s",
    async (how) => {
      const app = await onGame();
      const sheet = await app.open("filters");
      const second = how === "Back after two" && (await app.open("menu"));
      app.history.replace("/game?q=owls", {});
      await app.settle();
      expect(app.loads).toEqual(["REPLACE /game?q=owls"]);
      const { key } = app.history.location.state;
      if (second) {
        app.press();
        await app.settle();
      }
      if (how === "its own button") sheet.close();
      else app.press();
      await app.settle();
      expect(app.trail().slice(0, 2)).toEqual(["/home", "[/game?q=owls]"]);
      expect(app.history.location.state.key).toBe(key);
      expect(app.loads).toEqual(["REPLACE /game?q=owls"]);
      app.press();
      await app.settle();
      expect(app.loads.at(-1)).toBe("BACK /home");
    },
  );
  it("makes no step of a link to the page it is on, and closes what lies over it", async () => {
    const app = await onGame();
    app.history.push("/game", {});
    await app.settle();
    expect(app.trail()).toEqual(["/home", "[/game]"]);
    await app.open("everything");
    const visit = app.history.visit();
    app.history.push("/game", {});
    await app.settle();
    expect(app.trail().slice(0, 2)).toEqual(["/home", "[/game]"]);
    expect(app.history.visit()).toBeGreaterThan(visit);
    app.press();
    await app.settle();
    expect(app.loads.at(-1)).toBe("BACK /home");
  });
  it("keeps the filter set in a sheet when a link leads on from it", async () => {
    const app = await onGame();
    await app.open("filters");
    app.history.replace("/game?q=owls", {});
    app.history.push("/lineup", {});
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game?q=owls", "[/lineup]"]);
    app.press();
    await app.settle();
    expect(app.loads.at(-1)).toBe("BACK /game?q=owls");
  });
  it("keeps that filter for Forward too", async () => {
    const app = await onGame();
    await app.open("filters");
    app.history.replace("/game?q=owls", {});
    app.history.back();
    await app.settle();
    expect(app.trail().slice(0, 2)).toEqual(["[/home]", "/game?q=owls"]);
  });
  it("counts pages, not layers, when a caller goes back", async () => {
    const app = await onGame();
    await app.open("sheet");
    await app.open("confirm");
    app.history.back();
    await app.settle();
    expect(app.trail()[0]).toBe("[/home]");
    expect(app.loads).toEqual(["GO /home"]);
  });
});

describe("two layers", () => {
  it("close one by one, the top one first", async () => {
    const app = await onGame();
    const closed: string[] = [];
    await app.open("sheet", closed);
    await app.open("confirm", closed);
    app.press();
    await app.settle();
    expect(closed).toEqual(["confirm"]);
    app.press();
    await app.settle();
    expect(closed).toEqual(["confirm", "sheet"]);
    expect(app.trail()[1]).toBe("[/game]");
  });
  it("close together in one long step back", async () => {
    const app = await onGame();
    const closed: string[] = [];
    await app.open("sheet", closed);
    await app.open("confirm", closed);
    app.win.history.go(-2);
    await app.settle();
    expect(closed).toEqual(["confirm", "sheet"]);
    expect(app.trail()[1]).toBe("[/game]");
  });
  it("close together by themselves", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    const confirm = await app.open("confirm");
    confirm.close();
    sheet.close();
    await app.settle();
    expect(app.trail()[1]).toBe("[/game]");
    expect(app.loads).toEqual([]);
  });
  it("keep the top one when the lower one goes", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    const confirm = await app.open("confirm");
    sheet.close();
    await app.settle();
    expect(app.trail().slice(0, 3)).toEqual(["/home", "/game", "[/game+]"]);
    app.press();
    await app.settle();
    expect(confirm.closed).toEqual(["confirm"]);
    expect(app.trail()[1]).toBe("[/game]");
  });
});

describe("Back in a hurry", () => {
  it("closes the layer, then leaves, on two quick presses", async () => {
    const app = await onGame();
    const { closed } = await app.open("sheet");
    app.press();
    app.press();
    await app.settle();
    expect(closed).toEqual(["sheet"]);
    expect(app.trail()[0]).toBe("[/home]");
    expect(app.loads).toEqual(["BACK /home"]);
  });
  it("closes two layers on two quick presses", async () => {
    const app = await onGame();
    const closed: string[] = [];
    await app.open("sheet", closed);
    await app.open("confirm", closed);
    app.press();
    app.press();
    await app.settle();
    expect(closed).toEqual(["confirm", "sheet"]);
    expect(app.trail()[1]).toBe("[/game]");
  });
  it.each([false, true])(
    "stays on the page when the layer closes itself while Back is running, exact %s",
    async (exact) => {
      const app = await onGame(exact);
      const sheet = await app.open("sheet");
      app.press();
      sheet.close();
      await app.settle();
      expect(app.trail()[1]).toBe("[/game]");
      expect(app.loads).toEqual([]);
    },
  );
  it("leaves on a Back right after closing, where steps are exact", async () => {
    const app = await onGame(true);
    const sheet = await app.open("sheet");
    sheet.close();
    await tick();
    await app.land();
    app.press();
    await app.settle();
    expect(app.loads).toEqual(["BACK /home"]);
  });
  it("stays on the page when two layers close themselves while Back is running", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    const confirm = await app.open("confirm");
    app.press();
    confirm.close();
    sheet.close();
    await app.settle();
    expect(app.trail()[1]).toBe("[/game]");
    expect(app.loads).toEqual([]);
  });
  it("keeps the next page when Back and closing meet a navigation", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    app.press();
    sheet.close();
    await tick();
    app.history.push("/lineup", {});
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/lineup]"]);
    expect(app.loads).toEqual(["PUSH /lineup"]);
  });
  it("leaves the page when Back comes after the layer has closed itself", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    sheet.close();
    await app.settle();
    app.press();
    await app.settle();
    expect(app.loads).toEqual(["BACK /home"]);
  });
  it("opens a layer that came while another one's Back was running", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    sheet.close();
    await tick();
    const { closed } = app.layer("toast menu");
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/game+]"]);
    app.press();
    await app.settle();
    expect(closed).toEqual(["toast menu"]);
  });
});

describe("Forward, reload and lost steps", () => {
  it("does not open a layer again on Forward", async () => {
    const app = await onGame();
    const { closed } = await app.open("sheet");
    app.press();
    await app.settle();
    app.win.history.go(1);
    await app.settle();
    expect(closed).toEqual(["sheet"]);
    expect(app.trail()[1]).toBe("[/game]");
    expect(app.loads).toEqual([]);
  });
  it("steps from the entry of a layer to its page after a reload", async () => {
    const before = await onGame();
    await before.open("sheet");
    await before.open("confirm");
    before.win.listeners.clear();
    const app = start(before.win);
    expect(app.history.location.href).toBe("/game");
    await app.settle();
    expect(app.trail()[1]).toBe("[/game]");
    expect(app.loads).toEqual([]);
    app.press();
    await app.settle();
    expect(app.loads).toEqual(["BACK /home"]);
  });
  it("keeps the filter of a page that is loaded again under a sheet", async () => {
    const before = await onGame();
    await before.open("sheet");
    before.history.replace("/game?q=owls", {});
    await before.settle();
    before.win.listeners.clear();
    const app = start(before.win);
    await app.settle();
    expect(app.trail()[1]).toBe("[/game?q=owls]");
  });
  it("goes nowhere before the page is drawn", async () => {
    const before = await onGame();
    await before.open("sheet");
    before.win.listeners.clear();
    const app = start(before.win, false);
    await tick();
    expect(app.win.queue).toEqual([]);
    app.arrive();
    await app.settle();
    expect(app.trail()[1]).toBe("[/game]");
  });
  it("drops the layers of another person or server with their screen", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    app.history.replace("/game?guild=2", {});
    sheet.close();
    await app.settle();
    expect(app.trail().slice(0, 2)).toEqual(["/home", "[/game?guild=2]"]);
  });
  it("still opens the next page when the browser never answers", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    sheet.close();
    await tick();
    app.win.queue.length = 0;
    app.history.push("/lineup", {});
    expect(app.loads).toEqual([]);
    await app.giveUp();
    expect(app.loads).toEqual(["PUSH /lineup"]);
    expect(app.win.queue).toEqual([]);
  });
});

describe("a link within the page", () => {
  const onMain = async () => {
    const app = await onGame();
    app.win.follow("#main");
    await app.settle();
    return app;
  };
  it("is one step, reported once, with a key that stays", async () => {
    const app = await onMain();
    expect(app.loads).toEqual(["PUSH /game#main"]);
    const { key, __TSR_index } = app.history.location.state;
    expect(__TSR_index).toBe(2);
    expect(app.win.entries[2]?.state).toMatchObject({ key, __TSR_index });
    app.win.follow("#main");
    await app.settle();
    expect(app.history.location.state).toMatchObject({ key, __TSR_index });
    expect(app.loads).toHaveLength(1);
    app.press();
    await app.settle();
    expect(app.loads.at(-1)).toBe("BACK /game");
  });
  it("lets Back close a sheet that opened after it", async () => {
    const app = await onMain();
    const { closed } = await app.open("sheet");
    app.press();
    await app.settle();
    expect(closed).toEqual(["sheet"]);
    expect(app.loads).toHaveLength(1);
    expect(app.trail()[2]).toBe("[/game#main]");
  });
  it("keeps what the page put in its entry, and asks about nothing", async () => {
    const app = await onGame();
    app.history.replace("/game", { workDialog: "1" });
    const asked = vi.fn(() => true);
    app.history.block({ blockerFn: asked });
    app.win.follow("#main");
    await app.settle();
    expect(app.history.location.state).toMatchObject({ workDialog: "1" });
    app.press();
    await app.settle();
    expect(app.trail()[1]).toBe("[/game]");
    expect(asked).not.toHaveBeenCalled();
    app.press();
    await app.settle();
    expect(asked).toHaveBeenCalledOnce();
  });
});

describe("a step that lands too late", () => {
  it("does not take the person off the next page", async () => {
    const app = await onGame();
    const sheet = await app.open("sheet");
    sheet.close();
    await tick();
    app.history.push("/lineup", {});
    await app.giveUp();
    expect(app.loads).toEqual(["PUSH /lineup"]);
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/lineup]"]);
    expect(app.loads).toEqual(["PUSH /lineup"]);
    app.press();
    await app.settle();
    expect(app.loads.at(-1)).toBe("BACK /game");
  });
  it("still counts when nothing has come in between", async () => {
    const app = await onGame();
    app.history.back();
    await app.giveUp();
    await app.settle();
    expect(app.loads).toEqual(["BACK /home"]);
  });
});

describe("dialogs of today, with an entry of their own", () => {
  it("need one Back, one press on Close, and get no second entry", async () => {
    for (const how of ["Back", "Close"]) {
      const app = await onGame();
      app.page.draws = false;
      app.history.push("/game", { headerMenu: { owner: "1", label: "Menu" } });
      app.layer("menu");
      app.arrive();
      await app.settle();
      expect(app.trail()).toEqual(["/home", "/game", "[/game]"]);
      if (how === "Back") app.press();
      else app.history.back();
      await app.settle();
      expect(app.trail()[1]).toBe("[/game]");
    }
  });
  it("close on Back when they open late and go back themselves", async () => {
    const app = await onGame();
    app.history.push("/game?player=8", {});
    await app.settle();
    app.history.openLayer(() => app.history.back());
    await app.settle();
    expect(app.trail().at(-1)).toBe("[/game?player=8+]");
    app.press();
    await app.settle();
    expect(app.trail()[1]).toBe("[/game]");
  });
});

describe("unsaved work", () => {
  const guard = async () => {
    const app = await onGame();
    let answer: (stay: boolean) => void = () => {};
    const asked: string[] = [];
    const release = app.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ currentLocation, nextLocation, action }) => {
        asked.push(
          `${action} ${currentLocation.pathname} ${nextLocation.pathname}`,
        );
        return new Promise<boolean>((resolve) => {
          answer = resolve;
        });
      },
    });
    return { app, asked, release, answer: (stay: boolean) => answer(stay) };
  };
  it("is not asked about when a layer opens or closes", async () => {
    const { app, asked } = await guard();
    const { closed } = await app.open("sheet");
    app.press();
    await app.settle();
    expect(closed).toEqual(["sheet"]);
    expect(asked).toEqual([]);
  });
  it.each([true, false])(
    "asks on its own page before Back, and staying is %s",
    async (stay) => {
      const { app, asked, answer } = await guard();
      app.press();
      await app.settle();
      const question = await app.open("Leave?");
      expect(asked).toEqual(["BACK /game /home"]);
      expect(app.trail()).toEqual(["/home", "/game", "[/game+]"]);
      answer(stay);
      question.close();
      await app.settle();
      expect(app.trail()[stay ? 1 : 0]).toBe(stay ? "[/game]" : "[/home]");
      expect(app.loads).toHaveLength(stay ? 0 : 1);
    },
  );
  it("asks again when the one who asked has left without an answer", async () => {
    const { app, asked, release } = await guard();
    app.press();
    await app.settle();
    release();
    await tick();
    const again = vi.fn(() => true);
    app.history.block({ blockerFn: again });
    app.press();
    await app.settle();
    expect(asked).toHaveLength(1);
    expect(again).toHaveBeenCalledOnce();
  });
  it("still takes the answer when the asker registers anew on each render", async () => {
    const { app, answer, release } = await guard();
    app.press();
    await app.settle();
    release();
    const again = vi.fn(() => true);
    app.history.block({ blockerFn: again });
    await tick();
    app.press();
    await app.settle();
    expect(again).not.toHaveBeenCalled();
    answer(false);
    await app.settle();
    expect(app.loads).toEqual(["BACK /home"]);
  });
  it("takes the answer of one who has saved and asks no more", async () => {
    const { app, answer, release } = await guard();
    app.press();
    await app.settle();
    release();
    await tick();
    answer(false);
    await app.settle();
    expect(app.loads).toEqual(["BACK /home"]);
  });
  it("gives the question's entry to the page that follows it", async () => {
    const { app, asked, answer } = await guard();
    app.history.push("/lineup", {});
    const question = await app.open("Leave?");
    expect(asked).toEqual(["PUSH /game /lineup"]);
    answer(false);
    question.close();
    await app.settle();
    expect(app.trail()).toEqual(["/home", "/game", "[/lineup]"]);
  });
});

describe("the last move", () => {
  it("says where the page lies and who drew the way there", async () => {
    const app = await onGame();
    expect(app.history.lastMove()).toEqual({
      direction: "forward",
      drawn: false,
    });
    app.win.drawn = true;
    app.press();
    await app.settle();
    expect(app.history.lastMove()).toEqual({ direction: "back", drawn: true });
    app.history.push("/players", {});
    expect(app.history.lastMove()).toEqual({
      direction: "forward",
      drawn: false,
    });
    app.history.replace("/lineup", {});
    expect(app.history.lastMove().direction).toBe("same");
  });
  it("says so for a layer too, which is no move between pages", async () => {
    const app = await onGame();
    await app.open("sheet");
    app.win.drawn = true;
    app.press();
    await app.settle();
    expect(app.history.lastMove()).toEqual({ direction: "same", drawn: true });
  });
});

describe("leaving for another document", () => {
  it("holds the step back of a layer, without a beforeunload", () => {
    const assign = vi.fn();
    const replace = vi.fn();
    vi.stubGlobal("location", { assign, replace });
    const before = vi.fn();
    whenHere(before);
    expect(before).toHaveBeenCalled();
    leave("/signed-out");
    leave("/sign-in", "replace");
    const after = vi.fn();
    whenHere(after);
    expect(assign).toHaveBeenCalledWith("/signed-out");
    expect(replace).toHaveBeenCalledWith("/sign-in");
    expect(after).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("how a page was reached", () => {
  /** A press on a link of the page, which the router answers with a push at once. */
  const follow = async (app: ReturnType<typeof start>, path: string) => {
    app.history.follow();
    app.history.push(path, {});
    await app.giveUp();
    await app.settle();
  };
  const go = async (app: ReturnType<typeof start>, path: string) => {
    app.history.push(path, {});
    await app.settle();
  };
  const followed = (app: ReturnType<typeof start>) =>
    !!app.history.location.state.followed;

  it("remembers a link of the page, and nothing else", async () => {
    const app = start();
    expect(followed(app)).toBe(false);
    await follow(app, "/calendar");
    expect(followed(app)).toBe(true);
    await go(app, "/lineup");
    expect(followed(app)).toBe(false);
  });
  it("keeps the answer of each entry through Back and Forward", async () => {
    const app = start();
    await follow(app, "/lineup");
    await go(app, "/calendar");
    app.press();
    await app.settle();
    expect(followed(app)).toBe(true);
    app.press();
    await app.settle();
    expect(followed(app)).toBe(false);
    app.history.forward();
    await app.settle();
    expect(followed(app)).toBe(true);
  });
  it("is still known after a reload", async () => {
    const app = start();
    await follow(app, "/lineup");
    expect(followed(start(app.win))).toBe(true);
  });
  it("stays with a page whose own view changes", async () => {
    const app = start();
    await follow(app, "/lineup");
    await go(app, "/lineup?view=bench");
    expect(followed(app)).toBe(true);
    app.history.replace("/lineup?view=ice", {});
    await app.settle();
    expect(followed(app)).toBe(true);
    await go(app, "/calendar");
    await follow(app, "/calendar?month=2");
    expect(followed(app)).toBe(false);
  });
  it("takes a link to the page it stands on as no step", async () => {
    const app = start();
    await follow(app, "/lineup");
    await follow(app, "/lineup");
    expect(app.trail()).toEqual(["/home", "[/lineup]"]);
    expect(followed(app)).toBe(true);
  });
});
