import { expect, it } from "vitest";
import { clubSearch } from "./shared";

it("carries the server and what the link adds", () => {
  expect(clubSearch("1", { view: "team" })({ team: "other" })).toEqual({
    guild: "1",
    view: "team",
  });
});

it("cannot be spread into a link's search", () => {
  // @ts-expect-error a spread function adds nothing, so the link loses the server
  expect({ ...clubSearch("1") }).toEqual({});
});
