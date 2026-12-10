import type { ActivenetConfig } from "../../../../src/stick-puck/adapters/activenet";
import type { Fixture } from "../../../support/rink-contract";
import { activenetDoc, fixturePack } from "../../../stick-puck-fixtures";

const parkBoard = (
  facility: string,
): { source: ActivenetConfig; dropIn: ActivenetConfig } => ({
  source: {
    adapter: "activenet",
    instance: "vancouver",
    query: "puck",
    facility,
  },
  dropIn: {
    adapter: "activenet",
    instance: "vancouver",
    query: "hockey",
    facility,
  },
});
const burnaby = (center: number, facility: string): ActivenetConfig => ({
  adapter: "activenet",
  instance: "burnaby",
  centers: [center],
  categories: [28],
  types: [7],
  facility,
});
const westVan = (query: string): ActivenetConfig => ({
  adapter: "activenet",
  instance: "westvanrec",
  query,
  facility: "Ice Arena",
});
const poco: ActivenetConfig = {
  adapter: "activenet",
  instance: "cityofportcoquitlam",
  categories: [49],
  facility: "Port Coquitlam Cmty Centre",
  aliases: ["Arena 1", "Arena 2 (Green)", "Arena 3 (Purple)"],
  goalieSuffix: " (18+)",
};

/** One rink of each instance, and a pack's worth of Vancouver ones. */
export const rinks = [
  {
    id: "hillcrest-arena",
    name: "Hillcrest Arena",
    url: "https://vancouver.ca/parks-recreation-culture/hillcrest-rink.aspx",
    ...parkBoard("Hillcrest Rink"),
  },
  {
    id: "britannia-arena",
    name: "Britannia Arena",
    url: "https://vancouver.ca/parks-recreation-culture/britannia-rink.aspx",
    ...parkBoard("Britannia Rink"),
  },
  {
    id: "trout-lake-arena",
    name: "Trout Lake Arena",
    url: "https://vancouver.ca/parks-recreation-culture/trout-lake-rink.aspx",
    ...parkBoard("Trout Lake Rink"),
  },
  {
    id: "west-vancouver-ice-arena",
    name: "West Vancouver Ice Arena",
    url: "https://westvancouver.ca/parks-recreation/ice-arena",
    source: westVan("puck"),
    dropIn: westVan("hockey"),
  },
  ...(
    [
      [180, "Rosemary Brown Recreation Centre (RBR)", "rosemary-brown"],
      [56, "Bill Copeland Sports Centre (BCS)", "bill-copeland"],
      [147, "Kensington Complex (KEN)", "kensington"],
    ] as const
  ).map(([center, facility, id]) => ({
    id,
    name: facility,
    url: "https://www.burnaby.ca/recreation-and-arts/activities-and-registration/daily-activities",
    source: burnaby(center, facility),
    dropIn: burnaby(center, facility),
  })),
  {
    id: "port-coquitlam-cc",
    name: "Port Coquitlam Community Centre",
    url: "https://www.portcoquitlam.ca/media/file/public-skate-schedule",
    source: poco,
    dropIn: poco,
  },
];

const stickPuckPage = (n: number, of: number) => {
  const doc = activenetDoc("vancouver");
  doc.body.activity_items = doc.body.activity_items.filter(
    (_, i) => i % of === n - 1,
  );
  doc.headers.page_info = { ...doc.headers.page_info, page_number: n, total_page: of };
  return JSON.stringify(doc);
};

/** The Vancouver sample with every field of its activities mapped by `edit`. */
const edited = (edit: (item: Record<string, unknown>) => unknown) => {
  const doc = activenetDoc("vancouver");
  doc.body.activity_items = doc.body.activity_items.map(
    (item) => edit(item) as Record<string, unknown>,
  );
  return JSON.stringify(doc);
};

export default {
  pack: fixturePack(rinks),
  body: () => JSON.stringify(activenetDoc("vancouver")),
  gap: () =>
    edited((item) => ({
      ...item,
      date_range_start: "2027-03-14",
      time_range: "2:30 AM - 4:00 AM",
    })),
  page: stickPuckPage,
  reshaped: {
    "a required field removed": () =>
      edited(({ time_range: _time, ...rest }) => rest),
    "a place nowhere named": () =>
      edited(({ location: _place, ...rest }) => rest),
    "a list replaced by an object": () =>
      JSON.stringify({ ...activenetDoc("vancouver"), body: { activity_items: {} } }),
    "an unsuccessful response code": () =>
      JSON.stringify({
        ...activenetDoc("vancouver"),
        headers: { response_code: "9999", response_message: "Session expired" },
      }),
    "an empty body": () => "",
  },
} satisfies Fixture;
