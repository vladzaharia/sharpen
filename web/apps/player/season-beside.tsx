import { Link } from "@tanstack/react-router";
import { ChevronRight, Settings } from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  Crest,
  Group,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { ASK_FOR_ACCESS, ROLE_REQUESTED } from "../../../src/copy";
import { clubCrest } from "../../brand";
import { keptOf, type SeasonGame } from "../../parts/season/log";
import { positionWords } from "../../parts/season/person";
import { playerPaths } from "../../routes";
import { SideLink } from "../../shell/area";
import { useWorkspace } from "../../workspace";
import type { PlayerMe, Read } from "./api";
import { Claims } from "./claim";
import { useNeedsSignal } from "./next/signal";
import { BestNight, hasPlus } from "./season-best";
import { clubSearch, roleName, useProfileWrite } from "./shared";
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
  const blocked = useNeedsSignal("Asking for a role needs a signal");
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
              item={team.id}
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

/** Everything of mine that is not a number of the season. */
export function Beside({
  person,
  suspension,
  best,
  onRecord,
  film,
  children,
}: {
  person: Read<PlayerMe>;
  suspension: ReturnType<typeof useSuspension>;
  best?: SeasonGame;
  onRecord: () => void;
  /** The season's figures from film, between the record and the teams. */
  film?: ReactNode;
  children?: ReactNode;
}) {
  const plus = hasPlus(person);
  const night = best && <BestNight game={best} plain={plus} />;
  // Without a number, finding the league's record of me comes before my best night.
  const numbered =
    !!person.registration.number || person.teams.some((team) => team.numeral);
  const claims = <Claims person={person} />;
  return (
    <>
      <Suspended mine={suspension} person={person} />
      {numbered ? night : claims}
      {numbered ? claims : night}
      <Record person={person} onOpen={onRecord} />
      {film}
      <Teams person={person} />
      {children}
      {person.personId && (
        <SideLink
          side="settings"
          className={`${buttonClass({ variant: "quiet" })} stride-season__settings`}
          data-tour="player-settings-link"
        >
          <Settings aria-hidden /> Settings
        </SideLink>
      )}
    </>
  );
}
