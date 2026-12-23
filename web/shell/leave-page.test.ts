import { createMemoryHistory } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { shellHistory } from "./history";

/** A visit: the list, then a page with two sides stepped to on it. */
async function visit() {
  const base = createMemoryHistory({ initialEntries: ["/list"] });
  const history = shellHistory(base, {
    go: (delta) => base.go(delta),
    exact: true,
    drawn: () => false,
    now: () => 0,
    whenHere: (then) => then(),
    stateless: () => false,
    stamp: () => {},
    wait: () => () => {},
  });
  const step = async (path: string) => {
    history.push(path);
    history.arrived(history.location.state.__TSR_key);
    await Promise.resolve();
  };
  await step("/page");
  await step("/page?side=a");
  await step("/page?side=b");
  return history;
}

describe("a page's own Back", () => {
  it("leaves the page and takes its sides along in one step", async () => {
    const history = await visit();
    expect(history.leavePage()).toBe(true);
    expect(history.location.href).toBe("/list");
  });

  it("asks once about unsaved words in the side", async () => {
    const history = await visit();
    let asked = 0;
    history.guardSide(() => {
      asked++;
      return Promise.resolve(false);
    });
    history.leavePage();
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    expect(asked).toBe(1);
    expect(history.location.href).toBe("/list");
  });

  it("leaves the browser's Back at one step", async () => {
    const history = await visit();
    history.back();
    expect(history.location.href).toBe("/page?side=a");
  });
});
