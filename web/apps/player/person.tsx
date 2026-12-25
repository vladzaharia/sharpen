import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, MessageSquare, Shirt } from "lucide-react";
import { useRef, useState } from "react";
import { Button, Failure, Sweater } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Poster } from "../../../packages/ui/src/poster";
import { toast } from "../../../packages/ui/src/toast";
import { MESSAGE_TEAMMATE } from "../../../src/copy";
import { nativeClient } from "../../../src/core/native-client";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError, embedded, openOutside } from "../../client";
import { Art, Foot, Scrub, ScrubWaits, Sums } from "../../parts/season/card";
import { figureOf, inGoal, lastGamesOf, lineOf } from "../../parts/season/log";
import { lookOf } from "../../parts/season/look";
import {
  Crew,
  LastGames,
  NextRow,
  positionWords,
  togetherWords,
  useArrival,
} from "../../parts/season/person";
import { playerPaths } from "../../routes";
import { BlockButton, Blocked, useBlocked } from "../../shell/account/block";
import { useFrame } from "../../shell/frame";
import { Styles } from "../../shell/styles";
import {
  askToMessage,
  type PlayerProfile,
  personQuery,
  type Read,
} from "./api";
import { usePlayerIdentity } from "./app";
import { useNeedsSignal } from "./next/signal";
import styles from "./person.css?url";
import { SeasonFrame } from "./season-frame";
import { useSeasonPlace } from "./season-read";
import { PickTask } from "./season-tasks";
import { useMates } from "./season-team";
import { clubSearch } from "./shared";

const TITLE = "Player";

export function PersonPage({ id }: { id: string }) {
  const { guild, team } = useSeasonPlace();
  const person = useQuery(personQuery(guild, id));
  const mine = usePlayerIdentity().data;
  if (person.data)
    return (
      <Ready
        person={person.data}
        retry={person.isError ? () => void person.refetch() : undefined}
      />
    );
  const look = lookOf(
    mine?.teams.find((entry) => entry.id === team) ?? mine?.teams[0],
    false,
  );
  const gone = person.error instanceof ApiError && person.error.status === 404;
  return (
    <SeasonFrame
      of={id}
      title={TITLE}
      view="team"
      paint={gone ? "steel" : look.hero}
      waits={!person.isError}
      picked={team}
      team={mine?.teams.find((entry) => entry.id === team) ?? mine?.teams[0]}
    >
      {gone ? (
        <div className="stride-season__none">
          <Sweater number="" colors={look.dark} />
          <Poster as="h2" lines={["Not found"]} cap={0.16} />
          <div className="stride-season__stand">
            <Link
              to={playerPaths.profile}
              search={clubSearch(guild, { view: "team" })}
              className={buttonClass({
                variant: "primary",
                size: "big",
                wide: true,
              })}
            >
              Back to the team
            </Link>
          </div>
        </div>
      ) : person.isError ? (
        <div className="stride-season__none">
          <Failure error={person.error} retry={() => void person.refetch()} />
        </div>
      ) : (
        <div className="stride-season__card" aria-busy="true">
          <div className="stride-season__card-side" data-side>
            <span className="sr-only">Loading</span>
            <Art person={{ name: "", numeral: "" }} colors={look.light} />
            <Foot look={look}>
              <ScrubWaits sums />
            </Foot>
          </div>
        </div>
      )}
    </SeasonFrame>
  );
}

function Ready({
  person,
  retry,
}: {
  person: Read<PlayerProfile>;
  /** A refresh failed: what is shown is what was last read. */
  retry?: () => void;
}) {
  const { guild, team: wanted, search } = useSeasonPlace();
  const { data: mine } = usePlayerIdentity();
  const [picking, setPicking] = useState(false);
  const clubs = person.teams;
  const team = clubs.find(({ id }) => id === wanted)?.id;
  const club = clubs.find(({ id }) => id === team) ?? clubs[0];
  const kit = mine?.teams.find(({ id }) => id === club?.id);
  const look = lookOf(kit, false);
  const mates = useMates(club?.id);
  const line = lineOf(person.stats, team);
  const goalie = !!line && inGoal(person.kind, line);
  const zone = person.timeZone ?? DEFAULT_TIMEZONE;
  const games = lastGamesOf(
    person.lastGames.filter((game) => !team || game.teamId === team),
    zone,
  ).slice(-10);
  const numeral = club?.numeral || person.numeral;
  const together = person.nextTogether;
  const blocked = useBlocked(
    guild,
    person.personId,
    !person.canMessage && person.personId !== mine?.personId,
  );
  /* In place of the way to reach them, once they are blocked. */
  const block = blocked ? (
    <Blocked guild={guild} entry={blocked} />
  ) : person.canMessage && clubs[0] ? (
    <div className="stride-person__block">
      <BlockButton
        guild={guild}
        name={person.name}
        target={{
          source: "player",
          person: person.personId,
          team: clubs[0].id,
        }}
      />
    </div>
  ) : null;
  /* In the pane it leads the side; on a narrow screen it stands in the card. */
  const { pane } = useFrame();
  const message = person.messageable && (
    <MessageButton
      key={person.personId}
      guild={guild}
      person={person.personId}
    />
  );
  const sweater = useRef<HTMLDivElement>(null);
  useArrival(sweater, person.personId);
  return (
    <>
      <Styles href={styles} />
      <SeasonFrame
        of={person.personId}
        title={person.name}
        view="team"
        paint={line ? look.hero : "steel"}
        picked={club?.id}
        team={kit}
        line={
          (line || clubs.length > 1) && (
            <>
              {clubs.length > 1 ? (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setPicking(true)}
                >
                  {team ? club?.name : "All teams"}
                  <ChevronDown data-chevron aria-hidden />
                </button>
              ) : (
                <p>{mates.season}</p>
              )}
            </>
          )
        }
        action={
          (line || clubs.length > 1) && (
            <Link
              to={playerPaths.profile}
              search={clubSearch(guild, {
                view: "team",
                ...(club && { team: club.id }),
              })}
            >
              <Shirt aria-hidden />
              {mates.mates.length ? "Played this season" : "Team"}
            </Link>
          )
        }
        beside={
          line &&
          ((pane && message) || together || games.length || block ? (
            <>
              {pane && message}
              {together && (
                <NextRow
                  name={togetherWords(together.game.kind)}
                  game={together.game}
                  answer={together.answer}
                  mine={false}
                  serverClock={person.serverClock}
                />
              )}
              <LastGames
                games={games}
                clubs={!team && clubs.length > 1 ? clubs : []}
              />
              {block}
            </>
          ) : undefined)
        }
      >
        {retry && <Failure error="Couldn’t load the latest." retry={retry} />}
        {line ? (
          <div className="stride-season__card" ref={sweater}>
            <div className="stride-season__card-side" data-side>
              <Art
                key={person.personId}
                figure={figureOf(line, goalie)}
                person={{ name: person.name, numeral }}
                colors={look.light}
                named={
                  <h2 className="stride-season__card-named">
                    {person.name} <small>{positionWords(person)}</small>
                  </h2>
                }
              />
              <Foot look={look}>
                <Sums line={line} goalie={goalie} />
                {games.length ? (
                  <Scrub
                    key={`${person.personId}/${team}`}
                    games={games}
                    goalie={goalie}
                    played={line.games}
                  />
                ) : (
                  <ScrubWaits />
                )}
                {!pane && message}
                <Crew
                  mates={mates.mates.filter(({ mine }) => !mine)}
                  current={person.personId}
                  link={(personId, rest) => (
                    <Link
                      {...rest}
                      to={playerPaths.person}
                      params={{ personId }}
                      search={clubSearch(guild, search)}
                      replace
                      resetScroll={false}
                    />
                  )}
                />
              </Foot>
            </div>
          </div>
        ) : (
          <div className="stride-season__none">
            <Sweater number={numeral} name={person.name} colors={look.dark} />
            <Poster as="h2" lines={[person.name]} cap={0.16} />
            <div className="stride-season__stand">
              {message}
              {together && (
                <NextRow
                  name={togetherWords(together.game.kind)}
                  game={together.game}
                  answer={together.answer}
                  mine={false}
                  serverClock={person.serverClock}
                />
              )}
              {block}
            </div>
          </div>
        )}
      </SeasonFrame>
      {picking && (
        <TeamPick
          person={person}
          team={team}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

/** Opens Discord's own direct message. A refusal takes the button away and says nothing. */
function MessageButton({ guild, person }: { guild: string; person: string }) {
  const offline = useNeedsSignal(MESSAGE_TEAMMATE);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (gone || offline) return null;
  const press = async () => {
    setBusy(true);
    const native = !!nativeClient(navigator.userAgent);
    /* A browser lets a tab open only during the press itself, so it opens before the answer. */
    const tab = embedded || native ? null : window.open("", "_blank");
    if (tab) tab.opener = null;
    try {
      const { discordId } = await askToMessage(guild, person);
      if (!discordId) {
        tab?.close();
        return setGone(true);
      }
      const url = `https://discord.com/users/${discordId}`;
      if (embedded) await openOutside(url);
      else if (tab) tab.location.replace(url);
      /* The apps hand this to Discord when it is installed, else to the browser. */ else
        location.assign(url);
    } catch (error) {
      tab?.close();
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      className="stride-person__message"
      variant="primary"
      size="big"
      wide
      disabled={busy}
      onClick={() => void press()}
    >
      <MessageSquare aria-hidden />
      {MESSAGE_TEAMMATE}
    </Button>
  );
}

function TeamPick({
  person,
  team,
  onClose,
}: {
  person: PlayerProfile;
  team?: string;
  onClose: () => void;
}) {
  const { data: mine } = usePlayerIdentity();
  const { goPerson } = usePersonPlace(person.personId);
  return (
    <PickTask
      teams={person.teams.map((club) => ({
        ...club,
        jerseyColors: mine?.teams.find(({ id }) => id === club.id)
          ?.jerseyColors,
        numeral: club.numeral || person.numeral,
      }))}
      team={team}
      onClose={onClose}
      onPick={(picked) => goPerson(picked.team)}
    />
  );
}

function usePersonPlace(personId: string) {
  const { guild, search, navigate } = useSeasonPlace();
  return {
    goPerson: (team?: string) =>
      void navigate({
        to: playerPaths.person,
        params: { personId },
        search: { ...search, guild, team },
        replace: true,
        resetScroll: false,
      }),
  };
}
