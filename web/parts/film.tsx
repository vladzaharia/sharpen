import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Block, Button, Sheet, Steps } from "../../packages/ui/src";
import { paintProps } from "../../packages/ui/src/paint";
import { SignInWay as SignInWayContext } from "../../packages/ui/src/states";
import webm from "../../scripts/fixtures/breakout.webm?url";
import { activity } from "../../src/training/practice";
import {
  clipStill,
  DrillReel,
  DrillRow,
  DrillRuler,
  DrillStill,
  FilmMoments,
  FilmRuler,
  FilmStill,
  momentStills,
  plusPaint,
  Reel,
  StillBook,
  StillsContext,
  TimeGap,
  useFilm,
  useStills,
} from "../apps/hone/film";
import { DrillJerseys } from "../apps/hone/lesson/jersey";
import { phaseAt, usePlayback } from "../apps/hone/lesson/playback";
import { PlusMark } from "../apps/hone/mark";
import mark from "../apps/hone/mark.css?url";
import {
  AngleContext,
  ReadContext,
  type ReadReplay,
} from "../apps/hone/replay/context";
import { offline, queryClient } from "../query-client";
import { Styles } from "../shell/styles";
import { SignInWay } from "../sign-in-way";
import type { States } from "./main";

const SECONDS = 4;
/** One short film, answered as the server does. */
const read: ReadReplay = async (id, asset, signal) => {
  if (id === "gone") throw new Response(null, { status: 404 });
  if (id === "broken") throw new Response(null, { status: 500 });
  if (id === "slow") await new Promise(() => {});
  if (asset.part === undefined)
    return Response.json({
      version: 1,
      seconds: SECONDS,
      parts: [{ index: 0, start: 0, seconds: SECONDS }],
    });
  return fetch(webm, { signal });
};
const clip = async (_: string, signal: AbortSignal) =>
  (await fetch(webm, { signal })).blob();
const angles = { replays: [], tracks: new Map(), clip };

function Film({ children }: { children: ReactNode }) {
  return (
    <ReadContext value={read}>
      <AngleContext value={angles}>
        <DrillJerseys value={{ assigned: { A: "8", B: "9" } }}>
          <Styles href={mark} />
          {/* A page keeps the room of the long cut at its right. */}
          <div style={{ paddingInlineEnd: "calc(var(--pad-r) - var(--pad))" }}>
            {children}
          </div>
        </DrillJerseys>
      </AngleContext>
    </ReadContext>
  );
}
const film = { id: "sunday" };
const moment = { before: 0.8, decision: 2, after: 3.2 };

function Clip({ net }: { net?: "net" | "both" }) {
  const head = useFilm({ ...film, start: 0, end: SECONDS }, moment.decision);
  const [asks, ask] = useState(false);
  const cut = useMemo(() => ({ id: "net", start: 0, end: SECONDS }), []);
  return (
    <Film>
      <Reel
        film={head}
        label={net ? "Both angles" : "Sunday, your entry"}
        bleed
        draws
        net={net && { cut, shows: net }}
      >
        {!net && (
          <Button style={{ position: "absolute", right: 16, top: "40%" }}>
            Angle
          </Button>
        )}
      </Reel>
      <FilmRuler
        film={head}
        label={net ? "Time, both angles" : "Time"}
        bleed
        marks={[
          { at: 0.8, name: "Dolo has it" },
          { at: 1.4, name: "You cross", kind: "offside" },
          { at: 3.2, name: "Goal", kind: "goal" },
        ]}
      />
      {!net && (
        <>
          <Button onClick={() => ask(true)}>Share clip</Button>
          {asks && (
            <Sheet title="Share clip" onClose={() => ask(false)}>
              Anyone in the team can see it.
            </Sheet>
          )}
          <FilmMoments film={head} moment={moment} />
          <TimeGap
            value="0.4"
            word="early"
            from={1.6}
            to={2}
            you="8"
            them="Puck"
            film={head}
          />
        </>
      )}
    </Film>
  );
}

function Trouble({ id, name }: { id: string; name: string }) {
  const head = useFilm({ id, start: 0, end: SECONDS });
  return (
    <Film>
      <Reel
        film={head}
        label={name}
        bleed
        draws={id !== "waiting"}
        height="180px"
        out={<button type="button">All clips</button>}
      />
    </Film>
  );
}

/** Pictures of the sample film, cut here as the server would send them. One of
 * them never comes. */
const seconds = [2, 1, 3, 0.8, 3.2];
async function cutStills(ids: string[], signal: AbortSignal) {
  const video = document.createElement("video");
  video.muted = true;
  video.src = webm;
  await new Promise((ready, failed) => {
    video.onloadeddata = ready;
    video.onerror = failed;
  });
  const pictures: Record<string, string> = {};
  for (const id of ids) {
    signal.throwIfAborted();
    const [, place, size] = id.split(".");
    const second = seconds[Number(place)];
    if (second === undefined) continue;
    await new Promise((ready) => {
      video.onseeked = ready;
      video.currentTime = second;
    });
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = size === "l" ? [1280, 720] : [384, 216];
    canvas
      .getContext("2d")
      ?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const [, data] = canvas.toDataURL("image/jpeg", 0.8).split(",");
    if (data) pictures[id] = data;
  }
  return pictures;
}

const clips = [
  {
    at: 2,
    name: "2:28",
    row: "Beat Lakers",
    stills: { at: 0, before: 3, after: 4 },
  },
  { at: 1, name: "0:52", row: "Beat Fog Hawks", stills: { at: 1 } },
  { at: 3, name: "1:12", row: "Beat Northshore", stills: { at: 9 } },
  { at: 3, name: "3:04", row: "Beat Barn Owls" },
];
function PicturedRow({ clip }: { clip: (typeof clips)[number] }) {
  const { near, pictures } = useStills(clipStill({ id: "sunday", ...clip }));
  return (
    <a
      ref={near}
      href="#clip"
      style={{ display: "flex", gap: 12, minHeight: 72 }}
    >
      <FilmStill film={film} at={clip.at} follows {...pictures}>
        {clip.name}
      </FilmStill>
      {clip.row}
    </a>
  );
}
function PicturedMoment({ stills }: { stills?: (typeof clips)[0]["stills"] }) {
  const head = useFilm({ ...film, start: 0, end: SECONDS }, moment.decision);
  const { near, pictures } = useStills(momentStills({ id: "sunday", stills }));
  return (
    <div ref={near}>
      <Reel
        film={head}
        label={stills ? "Tuesday, your assist" : "Tuesday, your shift"}
        bleed
        picture={pictures.decision}
      />
      <FilmRuler
        film={head}
        label={stills ? "Time of the assist" : "Time of the shift"}
        bleed
      />
      <FilmMoments
        film={head}
        moment={moment}
        pictures={pictures}
        label={stills ? "The assist" : "The shift"}
      />
    </div>
  );
}
function Pictured({ children }: { children: ReactNode }) {
  const [book] = useState(() => new StillBook(cutStills, "sample"));
  useEffect(() => () => book.clear(), [book]);
  return (
    <Film>
      <StillsContext value={book}>{children}</StillsContext>
    </Film>
  );
}

function Elsewhere() {
  const head = useFilm({ ...film, start: 0, end: SECONDS }, moment.decision);
  const cut = useMemo(() => ({ id: "net", start: 3, end: SECONDS }), []);
  return (
    <Film>
      <Reel
        film={head}
        label="Goalie clip elsewhere"
        bleed
        draws
        height="180px"
        net={{ cut, shows: "net" }}
      />
    </Film>
  );
}

function Changes() {
  const [id, setId] = useState("sunday");
  return (
    <Film>
      <FilmStill film={{ id }} at={2} label="the next one" draws />
      <Button onClick={() => setId("monday")}>Next film</Button>
    </Film>
  );
}

const entry = activity(0, 2, false);
const drills = [0, 1, 2].map((number) => activity(number, 2, false));
function Drill() {
  const scene = entry.pair.show;
  const playback = usePlayback(scene, false);
  return (
    <Film>
      <DrillReel scene={scene} playback={playback} bleed path />
      <DrillRuler
        scene={scene}
        playback={playback}
        label="Drill time"
        bleed
        marks={[{ at: (scene.decision * scene.duration) / 100 }]}
      />
      <Steps
        label="Steps"
        items={scene.beats}
        current={phaseAt(scene, playback.time)}
      />
    </Film>
  );
}
function Drills() {
  const [current, pick] = useState("1");
  return (
    <DrillRow
      label="Drills"
      current={current}
      onPick={pick}
      drills={drills.map((drill, index) => ({
        id: String(index),
        drill,
        name: drill.title,
        note: "8 min",
        done: index === 0,
      }))}
    />
  );
}
const parts = (
  <>
    <p>
      <PlusMark size="30px" label="Hone+" />
    </p>
    <TimeGap
      value="0.4"
      word="early"
      from={3.28}
      to={3.68}
      you="8"
      them="Puck"
    />
    <Drills />
  </>
);

// The browser's own word stands for a request that did or did not answer.
window.addEventListener("offline", () => offline.signal.lost());
window.addEventListener("online", () => offline.signal.answered());

const drawings: States = {
  Clip: () => <Clip />,
  "Both angles": () => <Clip net="both" />,
  "Behind the net": () => <Clip net="net" />,
  "Goalie clip elsewhere": () => <Elsewhere />,
  "Another film": () => <Changes />,
  Stills: () => (
    <Film>
      <FilmStill film={film} at={2} label="your assist, 2:28" bleed draws>
        Your assist 2:28
      </FilmStill>
      <div>
        <FilmStill film={film} at={3} label="0:37" draws>
          0:37
        </FilmStill>
      </div>
      <div>
        <FilmStill film={film} at={3} label="the clip without a picture" />
      </div>
      <div>
        <a href="#clip" style={{ display: "flex", gap: 12, minHeight: 72 }}>
          <FilmStill film={film} at={1} follows draws>
            0:37
          </FilmStill>
          Beat Wolves
        </a>
      </div>
    </Film>
  ),
  "Stills with pictures": () => (
    <Pictured>
      {clips.map((clip) => (
        <PicturedRow key={clip.name} clip={clip} />
      ))}
    </Pictured>
  ),
  "Moment with pictures": () => (
    <Pictured>
      <PicturedMoment stills={clips[0]?.stills} />
    </Pictured>
  ),
  "Moment without pictures": () => (
    <Pictured>
      <PicturedMoment />
    </Pictured>
  ),
  "Waits to be wanted": () => <Trouble id="waiting" name="Not opened yet" />,
  Loading: () => <Trouble id="slow" name="On its way" />,
  Failed: () => <Trouble id="broken" name="Not loaded" />,
  Gone: () => <Trouble id="gone" name="Taken away" />,
  Drill: () => <Drill />,
  "Drills in a row": () => (
    <Film>
      <Drills />
      <DrillStill drill={entry} cut />
    </Film>
  ),
  "On time": () => (
    <Film>
      <TimeGap
        value="0.6"
        word="before the shot"
        from={3.48}
        to={4.05}
        you="31"
        them="Shot"
        good
      />
    </Film>
  ),
  "A block that is all Hone+": () => (
    <Film>
      <Block id="plus" paint={plusPaint} shut={{ name: "Sunday, Wolves" }}>
        {parts}
      </Block>
    </Film>
  ),
  "Quiet, and on another paint": () => (
    <Film>
      <div
        {...paintProps(plusPaint, true)}
        style={{ background: "var(--block)", color: "var(--ink)", padding: 16 }}
      >
        {parts}
      </div>
      <div
        {...paintProps("accent")}
        style={{ background: "var(--block)", color: "var(--ink)", padding: 16 }}
      >
        {parts}
      </div>
    </Film>
  ),
};

export const states: States = Object.fromEntries(
  Object.entries(drawings).map(([name, Drawing]) => [
    name,
    () => (
      <QueryClientProvider client={queryClient}>
        <SignInWayContext value={SignInWay}>
          <Drawing />
        </SignInWayContext>
      </QueryClientProvider>
    ),
  ]),
);
