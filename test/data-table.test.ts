import { describe, expect, it } from "vitest";
import {
  nextSort,
  pageRange,
  rowAfter,
  selectRows,
  stretch,
  tickable,
} from "../packages/ui/src/data-table-state";
import { rulerTicks, tickEvery } from "../packages/ui/src/ruler-state";

describe("data table", () => {
  it("turns the sorted column over and starts a new one upwards", () => {
    const up = nextSort(undefined, "name");
    expect(up.direction).toBe("ascending");
    expect(nextSort(up, "name").direction).toBe("descending");
    expect(nextSort(up, "games")).toEqual({
      column: "games",
      direction: "ascending",
    });
  });

  it("keeps a walk inside the rows", () => {
    expect(rowAfter("ArrowUp", 0, 3)).toBe(0);
    expect(rowAfter("ArrowDown", 2, 3)).toBe(2);
    expect(rowAfter("End", 0, 3)).toBe(2);
    expect(rowAfter("a", 0, 3)).toBeNull();
  });

  it("ticks a stretch either way and keeps what is on other pages", () => {
    const ids = [1, 2, 3, 4];
    expect(stretch(ids, 3, 1)).toEqual([1, 2, 3]);
    expect(stretch(ids, 9, 2)).toEqual([2]);
    expect(selectRows([9, 1], [1, 2], true)).toEqual([9, 1, 2]);
    expect(selectRows([9, 1, 2], [1, 2], false)).toEqual([9]);
  });

  it("holds a page inside the rows there are", () => {
    expect(pageRange(240, 100, 200)).toEqual({ from: 200, to: 240 });
    expect(pageRange(3, 100, 200)).toEqual({ from: 0, to: 3 });
  });
});

describe("ruler ticks", () => {
  it("draws every fifth long", () => {
    const { short, long } = rulerTicks(0, 60, 5);
    expect(long).toBe("M0.0 58V43M416.7 58V43M833.3 58V43");
    expect(short.split("M")).toHaveLength(11);
  });

  it("draws nothing for a range it cannot", () => {
    expect(rulerTicks(5, 5, 1)).toEqual({ short: "", long: "" });
    expect(tickEvery(60)).toBe(5);
    expect(tickEvery(8)).toBe(0.5);
  });
});

describe("rows that cannot be ticked", () => {
  it("are left out of what select all ticks, so one row left can be ticked and cleared", () => {
    const rows = [{ id: "club" }, { id: "league", fixed: true }];
    expect(tickable(rows)).toEqual(["club"]);
    const all = selectRows([], tickable(rows), true);
    expect(selectRows(all, tickable(rows), false)).toEqual([]);
  });
});
