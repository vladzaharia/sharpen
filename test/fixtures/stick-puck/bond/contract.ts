import type { Fixture } from "../../../support/rink-contract";
import { bondPage, bondSlots } from "../../../stick-puck-fixtures";

export default {
  body: () => bondPage(bondSlots()),
  gap: () =>
    bondPage(
      bondSlots().map((slot) => ({
        ...slot,
        startDate: "2027-03-14T00:00:00.000Z",
        startTime: "02:30:00",
        endTime: "04:00:00",
      })),
    ),
  reshaped: {
    "a required field removed": () =>
      bondPage(bondSlots().map(({ startDate: _startDate, ...rest }) => rest)),
    "an array replaced by an object": () =>
      bondPage({} as unknown as unknown[]),
    "an empty body": () => "",
  },
} satisfies Fixture;
