import { isValidElement, type ReactNode } from "react";
import { expect, it } from "vitest";
import { eventItem } from "./calendar-day";

const zone = "America/Los_Angeles";
const at = (iso: string) => Date.parse(`${iso}-08:00`) / 1000;

it("says the day of an event that still waits to be sent", () => {
  const item = eventItem(
    {
      event: {
        id: "1",
        startsAt: at("2026-12-24T19:00:00"),
        endsAt: at("2026-12-24T21:00:00"),
        cancelled: false,
      },
      pending: true,
    } as unknown as Parameters<typeof eventItem>[0],
    {
      guild: "g",
      team: { id: "a", name: "Owls" },
      search: {},
      zone,
    } as unknown as Parameters<typeof eventItem>[1],
    at("2026-12-22T09:00:00"),
    { edit() {}, cancel() {}, replies() {} },
  );
  const body = item.body as ReactNode;
  const lede = isValidElement<{ lede?: string }>(body) ? body.props.lede : "";
  expect(lede).toMatch(/Thu|24/);
  expect(lede).toContain("sending");
});
