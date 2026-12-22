import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useWorkspace } from "../../../workspace";
import { personQuery } from "../api";
import { scoreOf } from "../next/words";
import { dateShort, opponentTeam, ownTeam } from "../shared";
import type { Pictures } from "./card-parts";
import type { Facts } from "./cards";
import { goalSteps } from "./goals";
import { isWhole } from "./lead";
import { useView } from "./view";

/** What the story and the pictures of this final can show. Null until there is a score. */
export function useFacts(): Facts | null {
  const { data, me, team } = useView();
  const { guild } = useWorkspace();
  const { game, played } = data;
  const personId = team ? me?.personId : undefined;
  const profile = useQuery({
    ...personQuery(guild, personId ?? ""),
    enabled: !!personId,
  }).data;
  const score = scoreOf(game);
  if (!score) return null;
  const all = team && played ? goalSteps(played) : [];
  const steps = isWhole(all, score, !!game.result?.decidedIn) ? all : [];
  const goalie = played?.goalies.find(
    (row) => personId && row.personId === personId,
  );
  const mine =
    goalie ??
    played?.skaters.find((row) => personId && row.personId === personId);
  const stats = profile?.stats.find(({ teamId }) => teamId === game.teamId);
  const keeps = !!game.myLine?.goalie;
  const counted =
    stats && (keeps ? stats.line.goalieGames : stats.line.games) > 0;
  return {
    us: ownTeam(game),
    them: opponentTeam(game),
    score,
    date: dateShort(game.startsAt, game.timeZone),
    steps,
    scorers: [
      ...new Set(all.flatMap(({ ours }) => (ours ? [ours.scorer] : []))),
    ],
    me: { first: me?.name?.split(" ")[0], numeral: mine?.numeral },
    // Without every goal nobody knows what the score was after mine.
    goal: steps.find(({ ours }) => ours?.mine),
    night:
      team && game.myLine && !game.mark
        ? {
            mvp: !!personId && game.result?.mvpPersonId === personId,
            line: game.myLine,
            savePct: goalie?.savePct,
          }
        : undefined,
    season:
      counted && !game.mark
        ? {
            line: stats.line,
            goalie: keeps,
            games: (profile?.lastGames ?? [])
              .filter(
                (row) => row.teamId === game.teamId && row.goalie === keeps,
              )
              .sort((a, b) => a.startsAt - b.startsAt)
              .slice(-11),
          }
        : undefined,
  };
}

const read = new Map<string, Promise<string | null>>();
/** The file as part of the page, so a picture made of it can be saved. */
export function inlined(address: string): Promise<string | null> {
  const before = read.get(address);
  if (before) return before;
  const reading = fetch(address)
    .then(async (response) => {
      if (!response.ok) return null;
      const blob = await response.blob();
      return new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    })
    .catch(() => null);
  read.set(address, reading);
  // A file that could not be read is asked for again the next time.
  void reading.then((file) => file ?? read.delete(address));
  return reading;
}

/** The logos and the font. Null until each is here or known to be missing. */
export function usePictures(addresses: string[]): Pictures | null {
  const [ready, setReady] = useState<Pictures | null>(null);
  const key = addresses.join(" ");
  useEffect(() => {
    let gone = false;
    const wanted = key.split(" ");
    void Promise.all([
      Promise.all(wanted.map(inlined)),
      ...["900 100px Archivo", '100px "Sharpen Clock Plain"'].map((font) =>
        document.fonts?.load(font).catch(() => []),
      ),
    ]).then(([files]) => {
      if (!gone)
        setReady(
          new Map(
            files.flatMap((file, index) =>
              file ? [[wanted[index] ?? "", file] as const] : [],
            ),
          ),
        );
    });
    return () => {
      gone = true;
    };
  }, [key]);
  return ready;
}
