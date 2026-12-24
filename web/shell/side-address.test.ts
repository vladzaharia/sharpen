import { expect, test } from "vitest";
import { sideNow } from "./side-address";

test.each([
  ["settings", "settings"],
  ["settings/subs", "sub-requests"],
  ["settings/reminders", "reminders"],
  ["settings/duties", "duties"],
  ["settings/duties/t1", "duties/t1"],
  ["settings/trips/times", "trips/times"],
  ["reminders", "reminders"],
  ["credits/t1", "credits/t1"],
])("the side %s opens %s", (old, now) => {
  expect(sideNow(old)).toBe(now);
});
