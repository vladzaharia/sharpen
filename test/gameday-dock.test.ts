import { describe, expect, it } from "vitest";
import { dockLine } from "../web/apps/gameday/dock-line";
import type { Op } from "../web/apps/queue-store";

const op = {} as Op;
const sync = (over: Partial<Parameters<typeof dockLine>[0]> = {}) => ({
  online: true,
  ops: [] as Op[],
  held: null,
  conflicts: [],
  ...over,
});
const held = { message: "Not allowed.", signedOut: false };
const conflict = [{ kind: "mark" }] as never;
const receipt = { text: "Hollander here", now: true };
const quiet = { text: "Next Hollander" };

describe("the dock's one line", () => {
  it("is empty with nothing to say", () => {
    expect(dockLine(sync())).toBeNull();
  });

  it("says the screen's quiet fact when nothing else needs the Captain", () => {
    expect(dockLine(sync(), quiet)).toBe("quiet");
  });

  it("puts saving above the quiet fact", () => {
    expect(dockLine(sync({ ops: [op] }), quiet)).toBe("saving");
  });

  it("puts changes by others above saving", () => {
    expect(dockLine(sync({ ops: [op], conflicts: conflict }), quiet)).toBe(
      "conflict",
    );
  });

  it("puts offline above changes by others, with or without unsaved changes", () => {
    expect(dockLine(sync({ online: false, conflicts: conflict }), quiet)).toBe(
      "offline",
    );
    expect(dockLine(sync({ online: false, ops: [op] }), quiet)).toBe("offline");
  });

  it("puts a held change above everything but a receipt, while online", () => {
    expect(
      dockLine(sync({ ops: [op], held, conflicts: conflict }), quiet),
    ).toBe("held");
    expect(dockLine(sync({ held }), quiet)).toBe("quiet");
  });

  it("lets a receipt keep the line while it lasts", () => {
    expect(
      dockLine(
        sync({ online: false, ops: [op], held, conflicts: conflict }),
        receipt,
      ),
    ).toBe("now");
  });
});
