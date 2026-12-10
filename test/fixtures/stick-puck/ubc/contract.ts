import type { Fixture } from "../../../support/rink-contract";
import { fixturePack, ubcEvents } from "../../../stick-puck-fixtures";

const source = {
  adapter: "ubc",
  location: "Doug Mitchell Thunderbird Sports Centre",
} as const;

export default {
  pack: fixturePack([
    {
      id: "ubc-thunderbird",
      name: "Doug Mitchell Thunderbird Sports Centre",
      url: "https://recreation.ubc.ca/ice/drop-in-ice/",
      source,
      dropIn: source,
    },
  ]),
  body: () => JSON.stringify(ubcEvents()),
  gap: () =>
    JSON.stringify(
      ubcEvents().map((event) => ({
        ...event,
        start: "2027-03-14 02:30:00",
        end: "2027-03-14 04:00:00",
      })),
    ),
  reshaped: {
    "a required field removed": () =>
      JSON.stringify(ubcEvents().map(({ start: _start, ...rest }) => rest)),
    "an array replaced by an object": () => JSON.stringify({}),
    "an empty body": () => "",
  },
} satisfies Fixture;
