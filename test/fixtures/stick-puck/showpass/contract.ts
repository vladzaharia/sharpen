import type { Fixture } from "../../../support/rink-contract";
import { fixturePack, showpassDoc } from "../../../stick-puck-fixtures";

const venue = "the-arenas-at-langley-events-centre";
const FIRST = "https://www.showpass.com/api/public/events/?page=";

/** The sample's events as Stick and Puck sessions: it holds only drop-ins. */
const stickPuck = () => {
  const doc = showpassDoc();
  for (const event of doc.results) {
    event.name = event.name.replace(
      /^.* Drop In Hockey/,
      "All Ages Stick and Puck",
    );
    for (const ticket of event.ticket_types)
      ticket.name = ticket.name.replace(
        /^.* Drop In Hockey/,
        "All Ages Stick and Puck",
      );
  }
  return doc;
};

export default {
  pack: fixturePack([
    {
      id: "langley-events-centre",
      name: "Langley Events Centre",
      url: "https://www.langleyeventscentre.com/communityprogramming",
      source: { adapter: "showpass", venue, q: "stick puck arenas" },
      dropIn: {
        adapter: "showpass",
        venue,
        q: "langley events centre hockey",
      },
    },
  ]),
  body: () => JSON.stringify(stickPuck()),
  gap: () => {
    const doc = stickPuck();
    for (const event of doc.results)
      event.local_starts_on = "2027-03-14T02:30:00-07:00";
    return JSON.stringify(doc);
  },
  page: (n, of) => {
    const doc = stickPuck();
    return JSON.stringify({
      ...doc,
      results: doc.results.filter((_, i) => i % of === n - 1),
      next: n < of ? `${FIRST}${n + 1}` : null,
    });
  },
  reshaped: {
    "a required field removed": () =>
      JSON.stringify({
        ...stickPuck(),
        results: stickPuck().results.map(
          ({ local_starts_on: _start, ...rest }) => rest,
        ),
      }),
    "an array replaced by an object": () =>
      JSON.stringify({ ...stickPuck(), results: {} }),
    "an empty body": () => "",
  },
} satisfies Fixture;
