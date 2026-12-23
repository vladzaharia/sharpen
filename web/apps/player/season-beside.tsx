import { Link } from "@tanstack/react-router";
import { ChevronRight, IceSkate, Route, Settings } from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  Crest,
  Group,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import {
  ASK_FOR_ACCESS,
  POSITION_NAMES,
  ROLE_REQUESTED,
} from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { clubCrest } from "../../brand";
import { keptOf, type SeasonGame } from "../../parts/season/log";
import { NextRow, positionWords } from "../../parts/season/person";
import { playerPaths } from "../../routes";
import { RingImage } from "../../ui";
import { useWorkspace } from "../../workspace";
import { MySignInMethods } from "../home/sign-in";
import { HoneLink } from "../hone/entry";
import { HoneMark } from "../hone/mark";
import type { PlayerGameRow, PlayerMe, PlayerProfile, Read } from "./api";
import { Claims } from "./claim";
import { crestOf, Face } from "./next/parts";
import { useNeedsSignal } from "./next/signal";
import { dayWord, isPractice, opponentOf } from "./next/words";
import { BestNight, hasPlus } from "./season-best";
import {
  ANSWER_WORDS,
  clubSearch,
  roleName,
  useNow,
  useProfileWrite,
  WaitlistLine,
} from "./shared";
import { Suspended, type useSuspension } from "./suspension";
import { profileTeams } from "./teams";

const ROW = { lead: true, fact: true, badge: true, last: true };

function Record({ person, onOpen }: { person: PlayerMe; onOpen: () => void }) {
  const kept = keptOf(person.stats);
  const {
    threePenalty = 0,
    majors = 0,
    suspensions = [],
  } = person.discipline ?? {};
  if (!kept && !threePenalty && !majors && !suspensions.length) return null;
  return (
    <Group name="Record">
      <button type="button" className="stride-season__record" onClick={onOpen}>
        <span className="stride-season__figures">
          {!!kept?.of && (
            <span>
              <small>Answered</small>
              <b>
                {kept.answered} of {kept.of}
              </b>
            </span>
          )}
          {(!!kept?.played || !!kept?.noShows) && (
            <span>
              <small>No-shows</small>
              <b>{kept.noShows}</b>
            </span>
          )}
          <span>
            <small>Penalty min</small>
            <b>{kept?.pim ?? 0}</b>
          </span>
        </span>
        <ChevronRight aria-hidden />
      </button>
    </Group>
  );
}

function Teams({ person }: { person: PlayerMe }) {
  const { guild } = useWorkspace();
  const { isBusy, write } = useProfileWrite();
  const blocked = useNeedsSignal("Asking for a role needs a signal.");
  const teams = profileTeams(person);
  const custom = person.registration.customTeam;
  const extra =
    custom &&
    !teams.some(({ name }) => name.toLowerCase() === custom.toLowerCase());
  if (!teams.length && !extra) return null;
  const position = positionWords(person).toLowerCase();
  return (
    <Group name="Teams">
      <RowList label="Teams" cells={{ ...ROW, action: true }}>
        {teams.map((team) => {
          const ask = person.accessAsks.find(
            ({ teamId }) => teamId === team.id,
          );
          return (
            <ListRow
              key={team.id}
              className="stride-season__team"
              lead={<Crest team={clubCrest(team)} size={32} decorative />}
              open={
                person.teams.some(({ id }) => id === team.id) ? (
                  <Link
                    to={playerPaths.profile}
                    search={clubSearch(guild, {
                      view: "team",
                      team: team.id,
                    })}
                  />
                ) : undefined
              }
              name={team.name}
              meta={[team.numeral, position, roleName(team.role)]
                .filter(Boolean)
                .join(", ")}
              action={
                ask?.asked ? (
                  <span className="stride-season__ask">{ROLE_REQUESTED}</span>
                ) : ask ? (
                  <Button
                    className="stride-season__ask"
                    disabled={isBusy(team.id)}
                    blocked={blocked}
                    onClick={() =>
                      void write(
                        team.id,
                        "access-ask",
                        { teamId: team.id },
                        { waitForRead: true },
                      )
                    }
                  >
                    {ASK_FOR_ACCESS}
                  </Button>
                ) : undefined
              }
            />
          );
        })}
        {extra && <ListRow key="custom" name={custom} />}
      </RowList>
    </Group>
  );
}

function skatesRow(person: PlayerMe) {
  const { preferred, current } = person.skates ?? {};
  const label = current ?? preferred;
  const id = person.registration.hollows.find(
    (entry) => entry.label === label,
  )?.id;
  const ring = HOLLOW_CATALOG.find((hollow) => hollow.id === id);
  const meta = !label
    ? undefined
    : current && current === preferred
      ? `${current} on skates and preferred`
      : [
          current && `${current} on skates`,
          preferred && `${preferred} preferred`,
        ]
          .filter(Boolean)
          .join(", ");
  return { ring, meta };
}

function More({ person }: { person: PlayerMe }) {
  const scope = useWorkspace();
  const search = clubSearch(scope.guild);
  const skates = skatesRow(person);
  return (
    <Group name="More">
      <RowList label="More" cells={ROW}>
        {person.teams.map((team) => (
          <ListRow
            key={team.id}
            lead={
              team.hone === "plus" ? <HoneMark plus /> : <Route aria-hidden />
            }
            open={
              <HoneLink team={team.id} section="hub">
                {null}
              </HoneLink>
            }
            name={team.hone === "plus" ? "Personal coaching" : "Training"}
            meta={person.teams.length > 1 ? team.name : undefined}
          />
        ))}
        {moduleOn(scope, "sharpening") && (
          <ListRow
            lead={
              skates.ring ? (
                <RingImage ring={skates.ring} size={30} />
              ) : (
                <IceSkate aria-hidden />
              )
            }
            open={<Link to={playerPaths.sharpening} search={search} />}
            name={skates.meta ? "My skates" : "Sharpening"}
            meta={skates.meta}
          />
        )}
        <ListRow
          tour={person.prefs ? "player-settings-link" : undefined}
          lead={<Settings aria-hidden />}
          open={
            <Link
              to={playerPaths.settings}
              search={search}
              data-tour="player-settings-link"
            />
          }
          name="Settings"
        />
      </RowList>
    </Group>
  );
}

/** Everything of mine that is not a number of the season. */
export function Beside({
  person,
  suspension,
  best,
  onRecord,
  children,
}: {
  person: Read<PlayerMe>;
  suspension: ReturnType<typeof useSuspension>;
  best?: SeasonGame;
  onRecord: () => void;
  children?: ReactNode;
}) {
  const plus = hasPlus(person);
  const night = best && <BestNight game={best} plain={plus} />;
  return (
    <>
      <Suspended mine={suspension} person={person} />
      {!plus && night}
      {person.nextGame && (
        <NextRow
          mine
          name="Next"
          game={person.nextGame}
          answer={person.nextGame.mine?.status}
          serverClock={person.serverClock}
        />
      )}
      {plus && night}
      <Claims person={person} />
      <Record person={person} onOpen={onRecord} />
      <Teams person={person} />
      {person.personId && <More person={person} />}
      {children}
      {person.personId && (
        <div className="stride-season__methods">
          <MySignInMethods />
        </div>
      )}
    </>
  );
}
