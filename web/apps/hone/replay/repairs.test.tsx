import { use } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HoneData } from "../../../../src/team/coaching/view";
import { StillsContext } from "../film";
import { ReplayAccess } from "./access";
import { type Moment, Seen } from "./moments";
import { Sightings } from "./sightings";
import { ReviewStops } from "./stops";
import type { Desk } from "./use-desk";

vi.hoisted(() =>
  vi.stubGlobal("location", new URL("https://sharpen.example/")),
);
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/moments.css?url", () => ({ default: "/moments.css" }));

describe("a play that did not work", () => {
  it("says what to look for", () => {
    const moment = {
      key: "offside",
      matched: false,
      goalie: false,
      scope: "You",
      hits: 1,
      seen: 2,
      unclear: 0,
    } as Moment;
    expect(renderToStaticMarkup(<Seen moment={moment} />)).toContain(
      "Did your teammate keep a skate back",
    );
  });
});

describe("a screen reader", () => {
  const spoken = (playing: boolean) => [
    renderToStaticMarkup(
      <Sightings
        number={3}
        times={[0]}
        now={0}
        playing={playing}
        jump={() => {}}
      />,
    ),
    renderToStaticMarkup(
      <ReviewStops
        stops={{ key: "support", times: [1, 2, 3] }}
        desk={{ id: "game-a", state: { seconds: 2, playing } } as Desk}
      />,
    ),
  ];
  it("speaks while the film is paused and not while it plays", () => {
    for (const html of spoken(false))
      expect(html).toContain('aria-live="polite"');
    for (const html of spoken(true)) expect(html).toContain('aria-live="off"');
  });
});

function Book() {
  return <p>{use(StillsContext) ? "pictures" : "none"}</p>;
}

describe("still pictures", () => {
  const shows = (data: object) =>
    renderToStaticMarkup(
      <ReplayAccess guild="g" team="t" staff data={data as HoneData}>
        <Book />
      </ReplayAccess>,
    );
  it("go to whoever gets the clips, with a player profile or without", () => {
    const data = { plus: true, hone: true, team: "t", practice: {} };
    expect(shows(data)).toBe("<p>pictures</p>");
    for (const closed of [{ plus: false }, { hone: false }, { team: "u" }])
      expect(shows({ ...data, ...closed })).toBe("<p>none</p>");
  });
});
