import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { SignInWay as SignInWayContext } from "../../packages/ui/src/states";
import webm from "../../scripts/fixtures/breakout.webm?url";
import type { Metric } from "../../src/team/coaching/topics";
import { FilmRuler, Reel, useFilm } from "../apps/hone/film";
import mark from "../apps/hone/mark.css?url";
import {
  Answer,
  type AnswerSide,
  answerPaint,
  type Clubs,
} from "../apps/hone/replay/answer";
import { ReadContext, type ReadReplay } from "../apps/hone/replay/context";
import { queryClient } from "../query-client";
import { Styles } from "../shell/styles";
import { SignInWay } from "../sign-in-way";
import type { States } from "./main";
import "./answer.css";

const read: ReadReplay = async (id, asset, signal) => {
  if (id === "gone") throw new Response(null, { status: 404 });
  if (asset.part === undefined)
    return Response.json({
      version: 1,
      seconds: 4,
      parts: [{ index: 0, start: 0, seconds: 4 }],
    });
  return fetch(webm, { signal });
};
const clubs: Clubs = {
  ours: { primary: "#7fd4f7", secondary: "#071a33" },
  theirs: { primary: "#1fa776", secondary: "#f2c14e" },
};

const line = { A: "7", B: "4", C: "19" };

type Told = {
  topic: Metric;
  matched?: boolean;
  goalie?: boolean;
  first?: AnswerSide;
  clubs?: Clubs;
  numbers?: Record<string, string>;
  print?: number;
  id?: string;
};

const cut = (element: HTMLElement | null) =>
  element?.querySelector<HTMLElement>(".hone-reel__cut") ?? null;

/** A block as the replay page has it: film, strip, row and what is said. */
function Told({
  topic,
  matched = false,
  goalie = false,
  first = "film",
  clubs: kit,
  numbers,
  print,
  id = "sunday",
}: Told) {
  const film = useFilm({ id, start: 0, end: 4 }, 2);
  const [side, setSide] = useState(first);
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [names, setNames] = useState<HTMLElement | null>(null);
  const shows = side === "film";
  return (
    <QueryClientProvider client={queryClient}>
      <SignInWayContext value={SignInWay}>
        <ReadContext value={read}>
          <Styles href={mark} />
          <section
            className="parts-answer"
            data-side={side}
            {...answerPaint(side, kit)}
          >
            <div className="parts-answer__film">
              <div>
                <div ref={setBox}>
                  <Reel film={film} label="Sunday" draws={id !== "gone"} />
                </div>
                {shows && <FilmRuler film={film} label="Time" />}
                <div ref={setStrip} />
                <div className="parts-answer__row" ref={setRow} />
                <div className="parts-answer__names" ref={setNames} />
              </div>
            </div>
            <div className="parts-answer__says">
              <Answer
                moment={{
                  key: topic,
                  matched,
                  print: print === undefined ? undefined : { number: print },
                  decision: 2,
                }}
                film={film}
                goalie={goalie}
                side={side}
                onSide={setSide}
                stage={cut(box)}
                strip={strip}
                row={row}
                names={names}
                clubs={kit}
                numbers={numbers}
              />
            </div>
          </section>
        </ReadContext>
      </SignInWayContext>
    </QueryClientProvider>
  );
}

export const states: States = {
  Yours: () => <Told topic="onTime" print={8} />,
  Coverage: () => <Told topic="hold" print={14} />,
  "Both clubs": () => (
    <Told topic="scout2" matched clubs={clubs} numbers={line} />
  ),
  "Clubs alike": () => (
    <Told
      topic="scout2"
      matched
      clubs={{
        ours: clubs.ours,
        theirs: { primary: "#8ccbe8", secondary: "#ffffff" },
      }}
    />
  ),
  "In net": () => <Told topic="scout7" matched goalie />,
  "Goalie, yours": () => <Told topic="goalieSet" goalie print={31} />,
  "Done right": () => <Told topic="onTime" matched print={8} />,
  "Nobody matched": () => <Told topic="scout2" clubs={clubs} />,
  "Film missing": () => <Told topic="onTime" id="gone" first="do" />,
};
