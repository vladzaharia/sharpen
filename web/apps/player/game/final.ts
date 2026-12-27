import type { Score } from "../../../../packages/ui/src";
import { winner } from "../../../../packages/ui/src/score-entry";
import { OUTCOME_WORDS } from "../../../../src/copy";
import { resultWords } from "../../../../src/core/results";
import { internalPath, publicUrl } from "../../../../src/hosts";
import { CANONICAL_ORIGIN } from "../../../../src/origin";
import type { PlayerGame, PlayerMe } from "../api";
import { profileTeams } from "../teams";

/** Overtime or a shootout. A result entered by hand stores "REG" for regulation. */
export const beyond = (decidedIn?: string | null) =>
  decidedIn && decidedIn !== "REG" ? decidedIn : undefined;

/** "Ice Owls win", "Rink Rats win, OT", "Tied". */
export function wonWords(us: string | undefined, them: string, score: Score) {
  const side = winner(score);
  return side ? `${side === "home" ? us : them} win` : OUTCOME_WORDS.tied;
}

type Said = { unofficial?: boolean; decidedIn?: string | null };

/** "Final", "Unofficial, OT". */
export const finalMark = ({ unofficial, decidedIn }: Said) =>
  [unofficial ? "Unofficial" : "Final", beyond(decidedIn)]
    .filter(Boolean)
    .join(", ");

/** A plain final needs no words beside its score. */
const marked = (said: Said) =>
  said.unofficial || beyond(said.decidedIn) ? finalMark(said) : undefined;

/** The line that signs a picture of the night. */
export const datedWords = (facts: Said & { date: string }) =>
  [marked(facts), facts.date].filter(Boolean).join(" · ");

/** What goes along with a shared picture. */
export const sharedWords = (words: string, facts: Said) =>
  [words, marked(facts)].filter(Boolean).join(". ");

/** Somebody in several servers lands in this one. Nothing else goes along. */
export const gameUrl = (page: URL, guild: string, inDiscord: boolean) =>
  new URL(
    publicUrl(
      `${internalPath(page)}?${new URLSearchParams({ guild })}`,
      // Inside Discord the page is served by Discord's proxy.
      inDiscord ? CANONICAL_ORIGIN : page.origin,
    ),
    page.origin,
  ).href;

export function forfeitWords(
  result?: { goalsFor: number | null; goalsAgainst: number | null } | null,
) {
  const { goalsFor: ours, goalsAgainst: theirs } = result ?? {};
  if (ours == null || theirs == null || ours === theirs) return "By forfeit";
  // "Forfeit" stands over it already.
  return resultWords(ours, theirs);
}

/** What heads a report that has no score to show. */
export const headWords = (
  result?: {
    forfeit?: boolean;
    goalsFor: number | null;
    goalsAgainst: number | null;
  } | null,
) =>
  result?.forfeit
    ? { word: "Forfeit", line: forfeitWords(result) }
    : { word: "Final", line: "No score reported" };

/** Whether there is anything of the night to show a player of the team. */
export function hasReport({ game, played }: PlayerGame, team: boolean) {
  return (
    team &&
    !!(
      game.mark ||
      game.myLine ||
      game.result?.mvp ||
      played?.goalRows?.length ||
      played?.goals?.length ||
      played?.skaters.length ||
      played?.goalies.length
    )
  );
}

/** My sweater: the sheet's, else the team's, else my own. */
export function numeralOf(
  played: PlayerGame["played"] | undefined,
  me: PlayerMe | undefined,
  teamId: string,
) {
  if (!me) return undefined;
  const row = [...(played?.skaters ?? []), ...(played?.goalies ?? [])].find(
    ({ personId }) => personId && personId === me.personId,
  );
  return (
    row?.numeral ||
    profileTeams(me).find((team) => team.id === teamId)?.numeral ||
    me.numeral
  );
}
