import type { Fixture } from "../../../support/rink-contract";

// The public product fields used by the schedule. No orders or customer data.
export const ticket = {
  id: 179013,
  name: "2026-12-21 (MON) @ 9:45AM-11:00AM Stick and Puck",
  categories: [{ slug: "sub-stick-and-puck-sessions" }],
  is_in_stock: true,
  is_password_protected: false,
};

export default {
  body: () => JSON.stringify([ticket]),
  gap: () => JSON.stringify([{ ...ticket, name: "2027-03-14 (SUN) @ 2:30AM-4:00AM Stick and Puck" }]),
  reshaped: {
    "missing product id": () => JSON.stringify([{ ...ticket, id: null }]),
    "missing time": () => JSON.stringify([{ ...ticket, name: "2026-12-21 Stick and Puck" }]),
    "a different category": () => JSON.stringify([{ ...ticket, categories:[{slug:"gym"}] }]),
    "an error document": () => JSON.stringify({ code: "error" }),
    "an empty body": () => "",
  },
} satisfies Fixture;
