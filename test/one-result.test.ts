import { expect, it } from "vitest";
import { answerWord, noReplyCount } from "../src/core/answers";
import { resultWords } from "../src/core/results";

it("says a result with our goals first", () => {
  expect(resultWords(4, 2)).toBe("Won 4–2");
  expect(resultWords(4, 2, { decidedIn: "REG" })).toBe("Won 4–2");
  expect(resultWords(2, 3, { decidedIn: "OT" })).toBe("Lost 2–3 OT");
  expect(resultWords(3, 3)).toBe("Tied 3–3");
  expect(resultWords(1, 0, { status: "forfeit", decidedIn: "SO" })).toBe(
    "Won 1–0, forfeit",
  );
  // The stored result decides, whatever the digits say.
  expect(resultWords(1, 0, { status: "forfeit", result: "L" })).toBe(
    "Lost 1–0, forfeit",
  );
});

it("says an answer, and that there is none", () => {
  expect(
    ["in", "maybe", "out", "scratch", "none", null].map(answerWord),
  ).toEqual(["In", "Maybe", "Out", "Out", "No reply", "No reply"]);
  expect(noReplyCount(2)).toBe("2 no reply");
});
