import type { Fixture } from "../../../support/rink-contract";
import { krakenDoc } from "../../../stick-puck-fixtures";

export default {
  body: () => JSON.stringify(krakenDoc()),
  gap: () => {
    const doc = krakenDoc();
    for (const event of doc.data) {
      event.attributes.start = "2027-03-14T02:30:00";
      event.attributes.end = "2027-03-14T04:00:00";
    }
    return JSON.stringify(doc);
  },
  page: (n, of) => {
    const doc = krakenDoc();
    return JSON.stringify({
      ...doc,
      data: doc.data.filter((_, i) => i % of === n - 1),
      meta: { page: { "current-page": n, "last-page": of } },
    });
  },
  reshaped: {
    "a required field removed": () => {
      const { data: _data, ...rest } = krakenDoc();
      return JSON.stringify(rest);
    },
    "an array replaced by an object": () =>
      JSON.stringify({ ...krakenDoc(), data: {} }),
    "an empty body": () => "",
  },
} satisfies Fixture;
