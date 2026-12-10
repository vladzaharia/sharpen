import type { Fixture } from "../../../support/rink-contract";
import { rectimesBookings } from "../../../stick-puck-fixtures";

export default {
  body: () => JSON.stringify(rectimesBookings()),
  gap: () =>
    JSON.stringify(
      rectimesBookings().map((b) => ({
        ...b,
        startTimeLocal: "2027-03-14T02:30:00",
        endTimeLocal: "2027-03-14T04:00:00",
      })),
    ),
  reshaped: {
    "a required field removed": () =>
      JSON.stringify(
        rectimesBookings().map(({ venueId: _venueId, ...rest }) => rest),
      ),
    "an array replaced by an object": () => JSON.stringify({}),
    "an empty body": () => "",
  },
} satisfies Fixture;
