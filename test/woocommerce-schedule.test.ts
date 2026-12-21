import { describe, expect, it, vi } from "vitest";
import { woocommerce } from "../src/stick-puck/adapters/index";
import { SEATTLE } from "../src/stick-puck/packs/seattle";
import type { SourceRequest } from "../src/stick-puck/types";
import catalog, { ticket } from "./fixtures/stick-puck/woocommerce/contract";

const rinks = SEATTLE.rinks.filter((r) => r.id === "kent-valley");
const plan = woocommerce.plan(rinks, { from: "2026-12-21", to: "2027-01-04" });
const request = plan[0] as SourceRequest;
const parse = (body: string) =>
  woocommerce.parse(rinks, body, SEATTLE, ["stick-puck"]);
const through = (body: string) => woocommerce.listedThrough?.(body, request);
const jan = {
  ...ticket,
  id: 191688,
  name: "2027-01-29 (FRI) @ 12:15PM-1:30PM Stick and Puck",
};

describe("Kent Valley public tickets", () => {
  it("plans only Stick and Puck and uses local dates across the year boundary", () => {
    expect(plan).toHaveLength(1);
    expect(request.kinds).toEqual(["stick-puck"]);
    const body = JSON.stringify([jan, ticket]);
    expect(through(body)).toBe("2027-01-29");
    expect(parse(body)).toEqual([
      {
        rinkId: "kent-valley",
        ref: "191688",
        kind: "stick-puck",
        startsAt: Date.UTC(2027, 0, 29, 20, 15) / 1000,
        endsAt: Date.UTC(2027, 0, 29, 21, 30) / 1000,
      },
      {
        rinkId: "kent-valley",
        ref: "179013",
        kind: "stick-puck",
        startsAt: Date.UTC(2026, 11, 21, 17, 45) / 1000,
        endsAt: Date.UTC(2026, 11, 21, 19) / 1000,
      },
    ]);
    expect(woocommerce.parse(rinks, body, SEATTLE, ["drop-in"])).toEqual([]);
  });
  it("keeps the ticket identity across time changes and never converts ticket stock into skater counts", () => {
    const old = parse(catalog.body())[0];
    const body = JSON.stringify([
      {
        ...ticket,
        is_in_stock: false,
        name: "2026-07-17 (FRI) @ 12:00PM-1:15PM Stick and Puck",
      },
      { ...jan, is_password_protected: true },
    ]);
    const sessions = parse(body);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toEqual({
      ...old,
      startsAt: Date.UTC(2026, 6, 17, 19) / 1000,
      endsAt: Date.UTC(2026, 6, 17, 20, 15) / 1000,
    });
  });
  it("rejects duplicate IDs, broken dates and a catalog that no longer isolates hockey", () => {
    expect(() => parse(JSON.stringify([ticket, ticket]))).toThrow(/duplicate/);
    for (const name of [
      "2026-12-22 (MON) @ 9:45AM-11:00AM Stick and Puck",
      "2026-12-21 (MON) @ 9:45AM-11:00AM Gym Drop-In",
      "2026-12-21 (MON) @ 19:45AM-11:00AM Stick and Puck",
    ]) {
      expect(() => parse(JSON.stringify([{ ...ticket, name }]))).toThrow();
    }
    expect(() => parse("[]")).toThrow();
  });
  it("drops ambiguous fall-back times", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(
        parse(
          JSON.stringify([
            {
              ...ticket,
              name: "2026-11-01 (SUN) @ 1:15AM-2:30AM Stick and Puck",
            },
          ]),
        ),
      ).toEqual([]);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });
  it("refuses an unsorted or truncated replacement, including a tie on the first day", () => {
    expect(() => through(JSON.stringify([ticket, jan]))).toThrow(/range/);
    const page = Array.from({ length: 99 }, (_, n) => ({ ...jan, id: n + 1 }));
    expect(() => through(JSON.stringify([...page, ticket]))).toThrow(/range/);
    expect(
      through(
        JSON.stringify([
          ...page,
          {
            ...ticket,
            name: "2026-12-18 (FRI) @ 9:45AM-11:00AM Stick and Puck",
          },
        ]),
      ),
    ).toBe("2027-01-29");
  });
});
