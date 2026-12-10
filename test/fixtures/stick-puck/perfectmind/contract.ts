import type { PerfectMindConfig } from "../../../../src/stick-puck/adapters/perfectmind";
import type { Fixture } from "../../../support/rink-contract";
import { fixturePack } from "../../../stick-puck-fixtures";
import nvrcStickAndPuck from "./nvrc-stick-and-puck.json";
import richmond from "./richmondcity.json";

type Doc = { classes: Record<string, unknown>[]; [key: string]: unknown };
const doc = (): Doc => structuredClone(richmond) as Doc;

const calendar: PerfectMindConfig = {
  adapter: "perfectmind",
  instance: "richmondcity",
  site: 23650,
  widget: "15f6af07-39c5-473e-b053-96653f77a406",
  calendar: "8bd697eb-ee1e-4067-b6bb-be1901a7753d",
  location: "Richmond Ice Centre",
};
const services: PerfectMindConfig = {
  adapter: "perfectmind",
  instance: "cityofcoquitlam",
  site: 23902,
  widget: "15f6af07-39c5-473e-b053-96653f77a406",
  calendar: "4f07c977-74de-46ab-9d0a-2397f83f254f",
  services: [{ id: "11111111-2222-4333-8444-555555555555", name: "Drop In Hockey" }],
  location: "Poirier Sport & Leisure Complex",
};
const courses: PerfectMindConfig = {
  adapter: "perfectmind",
  instance: "nvrc",
  listing: "courses",
  site: 23734,
  widget: "a28b2c65-61af-407f-80d1-eaa58f30a94a",
  calendar: "a1213731-2476-4eb7-9546-31627d57fd70",
  services: [{ id: "1bde64a3-89e3-40dd-acf5-6de7faacb795", name: "Stick & Puck" }],
  location: "Harry Jerome Community Recreation Centre",
};

/** The calendar's own rink first: the contract pages the first request the pack plans. */
export const rinks = [
  {
    id: "richmond-ice-centre",
    name: "Richmond Ice Centre",
    url: "https://www.richmond.ca/",
    source: calendar,
    dropIn: calendar,
  },
  {
    id: "poirier",
    name: "Poirier Sport & Leisure Complex",
    url: "https://www.coquitlam.ca/",
    source: services,
    dropIn: services,
  },
  {
    id: "harry-jerome",
    name: "Harry Jerome Community Recreation Centre",
    url: "https://www.nvrc.ca/",
    source: courses,
    dropIn: courses,
  },
];

export const nvrcStickAndPuckDoc = () => structuredClone(nvrcStickAndPuck);

export default {
  pack: fixturePack(rinks),
  body: () => JSON.stringify(doc()),
  gap: () =>
    JSON.stringify({
      ...doc(),
      classes: doc().classes.map((c) => ({
        ...c,
        OccurrenceDate: "20270314",
        FormattedStartDate: "Sun, Mar 14th, 2027",
        FormattedStartTime: "02:30 AM",
        FormattedEndTime: "04:00 AM",
      })),
    }),
  page: (n, of) =>
    JSON.stringify({
      ...doc(),
      classes: doc().classes.filter((_, i) => i % of === n - 1),
      nextKey: n < of ? `2026-12-${14 + n}` : "2026-12-30",
    }),
  reshaped: {
    "a required field removed": () =>
      JSON.stringify({
        ...doc(),
        classes: doc().classes.map(({ EventName: _name, ...rest }) => rest),
      }),
    "an array replaced by an object": () => JSON.stringify({ classes: {} }),
    "an empty body": () => "",
  },
} satisfies Fixture;
