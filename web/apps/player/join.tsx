import { Link } from "@tanstack/react-router";
import {
  CalendarDays,
  Compass,
  Hourglass,
  Map as MapIcon,
  UserPlus,
  UserRound,
} from "lucide-react";
import {
  Actions,
  Block,
  Button,
  Crest,
  Foot,
  Plate,
  Poster,
  Sweater,
} from "../../../packages/ui/src";
import { wearOf } from "../../../packages/ui/src/wear";
import {
  ASK_FOR_ACCESS,
  JOIN_AGAIN,
  JOIN_ASK,
  JOIN_ASKED,
  JOIN_DECIDES,
  JOIN_TAKE_BACK,
  ROLE_REQUESTED,
} from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { clubCrest } from "../../brand";
import { playerPaths } from "../../routes";
import { Next } from "../../shell/next";
import { DetailsPlace } from "../../shell/place";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import { askedWhen } from "../join-requests";
import type { PlayerHome, PlayerMe } from "./api";
import { ClaimRows } from "./claim";
import joinCss from "./join.css?url";
import { FindIce } from "./next/clear";
import { useHome } from "./next/context";
import { IceNear } from "./next/ice-near";
import { LastGame } from "./next/night";
import { ACTION, inAction } from "./next/parts";
import { useNeedsSignal } from "./next/signal";
import { RegisterDialog } from "./register-sheet";
import { clubSearch, roleName, useProfileWrite } from "./shared";
import { profileTeams } from "./teams";
import { useJoin } from "./use-join";

const JOB = [{ id: "join", kind: "join" as const, place: "next", rank: 0 }];

/** The first page of somebody the club does not know yet, or who has no team. */
export function Join({
  teams,
  registering,
  register,
}: {
  teams: PlayerHome["teams"];
  /** The form is open, or shows how it ended. */
  registering: boolean;
  register(open: boolean): void;
}) {
  const { me } = useHome();
  const known = !me || me.registered;
  const name = me?.name || "You";
  return (
    <>
      <Styles href={joinCss} />
      <Next
        jobs={JOB}
        render={{
          join: () => (
            <Block
              key="join"
              id="join"
              paint="accent"
              shut={{
                sign: !known ? (
                  <UserPlus aria-hidden />
                ) : me?.numeral ? (
                  <Plate number={me.numeral} label={me.numeral} />
                ) : (
                  <UserRound aria-hidden />
                ),
                name,
              }}
            >
              {me && !me.registered ? (
                <Unregistered me={me} onRegister={() => register(true)} />
              ) : (
                <Teamless me={me} teams={teams} />
              )}
            </Block>
          ),
        }}
      />
      {registering && me && (
        <RegisterDialog me={me} onClose={() => register(false)} />
      )}
    </>
  );
}

/** The sweater of the club or the team, as large as the field allows: with the
 * number, or blank until one is picked. */
function Jersey({ me, number }: { me?: PlayerMe; number?: string | null }) {
  const kit = me?.teams.find(({ jerseyColors }) => jerseyColors)?.jerseyColors
    ?.home;
  const color =
    me &&
    (profileTeams(me).find((team) => team.color)?.color ??
      me.leagueSuggestions.find((row) => row.color)?.color);
  return (
    <div className="stride-join__jersey">
      <Sweater
        number={number ?? undefined}
        name={number ? me?.name : undefined}
        colors={
          kit ?? (color ? { primary: color, secondary: "#ffffff" } : undefined)
        }
      />
    </div>
  );
}

function Unregistered({
  me,
  onRegister,
}: {
  me: PlayerMe;
  onRegister(): void;
}) {
  const club = useWorkspace().server?.name;
  const mine = me.registration.memberships ?? [];
  const forWhom = [
    mine.map(({ name }) => name).join(", ") || club,
    me.registration.season,
  ]
    .filter(Boolean)
    .join(" · ");
  // Whoever has a number on every team is not asked to pick one.
  const given =
    mine.length && mine.every(({ numeral }) => numeral) ? mine[0]?.numeral : "";
  return (
    <>
      <Poster
        lines={given ? ["You’re", given] : ["Pick your", "number"]}
        cap={0.22}
      />
      {forWhom && <p className="stride-join__for">{forWhom}</p>}
      {me.personId && <ClaimRows person={me} />}
      <Jersey me={me} number={given} />
      <Foot className="stride-join__foot">
        <Button variant="primary" size="big" wide onClick={onRegister}>
          Register
        </Button>
        <Actions>
          <CalendarLink />
          <FindIce sign={<Compass aria-hidden />} />
          <RinkGuide team={!!me.teams.length} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Ice />
    </>
  );
}

function Teamless({
  me,
  teams,
}: {
  me?: PlayerMe;
  teams: PlayerHome["teams"];
}) {
  const scope = useWorkspace();
  const { data } = useHome();
  const join = useJoin();
  const open = join.view?.request;
  const asked = open?.state === "asked" ? open : undefined;
  const toAsk = join.view?.teams ?? [];
  // The team that said no, while it still cannot be asked again.
  const refused =
    open?.state === "not-accepted" &&
    toAsk.some((team) => team.id === open.team && !team.canAsk);
  const { isBusy, write } = useProfileWrite();
  const noSignal = useNeedsSignal("Your request needs a signal");
  const listed = me ? profileTeams(me) : teams;
  const ice = moduleOn(scope, "stick-puck");
  // With no team to ask, somebody else has to do the adding.
  const asks = listed.some((team) =>
    me?.accessAsks.some((row) => row.teamId === team.id),
  );
  return (
    <>
      {!join.loading && (
        <Poster
          lines={
            open?.state === "asked"
              ? ["Asked", "to join"]
              : refused
                ? ["Not", "accepted"]
                : ["No team", "yet"]
          }
          cap={toAsk.length ? 0.26 : 0.22}
        />
      )}
      {!!toAsk.length && <p className="stride-join__for">{JOIN_DECIDES}</p>}
      {!!toAsk.length && (
        <ul className="stride-join__asks" aria-label="Teams">
          {toAsk.map((team) => {
            const mine = asked?.team === team.id;
            return (
              <li key={team.id} data-wear={wearOf(team.id)}>
                <Crest team={clubCrest(team)} size={44} decorative />
                <b>
                  {team.name}
                  {mine && (
                    <small>
                      {JOIN_ASKED}{" "}
                      {askedWhen(asked.askedAt, data.timeZone).replace(
                        /^To(day|night)/,
                        "to$1",
                      )}
                    </small>
                  )}
                  {refused && open?.team === team.id && (
                    <small>{JOIN_AGAIN}</small>
                  )}
                </b>
                {mine ? (
                  <Button
                    variant="quiet"
                    className="stride-join__back"
                    blocked={noSignal}
                    disabled={join.busy}
                    onClick={() =>
                      void join.send({ action: "take-back", id: asked.id })
                    }
                  >
                    {JOIN_TAKE_BACK}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    blocked={noSignal}
                    disabled={join.busy || !team.canAsk}
                    onClick={() =>
                      void join.send({ action: "ask", team: team.id })
                    }
                  >
                    {JOIN_ASK}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!join.loading && !toAsk.length && !asks && scope.server && (
        <p className="stride-join__for">
          {scope.server.name} managers add players
        </p>
      )}
      {!toAsk.length && !!listed.length && (
        <ul className="stride-join__asks" aria-label="My teams">
          {listed.map((team) => {
            const ask = me?.accessAsks.find((row) => row.teamId === team.id);
            const role = roleName(
              me?.teams.find((row) => row.id === team.id)?.role ?? null,
            );
            return (
              <li key={team.id} data-wear={wearOf(team.id)}>
                <Crest team={clubCrest(team)} size={44} decorative />
                <b>
                  {team.name}
                  {role && <small>{role}</small>}
                </b>
                {ask &&
                  (ask.asked ? (
                    <Button disabled>
                      <Hourglass aria-hidden />
                      Requested
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      blocked={noSignal}
                      disabled={isBusy(team.id)}
                      onClick={async () => {
                        const outcome = await write(
                          team.id,
                          "access-ask",
                          { teamId: team.id },
                          { waitForRead: true },
                        );
                        if (outcome.ok) outcome.notify(ROLE_REQUESTED);
                      }}
                    >
                      {ASK_FOR_ACCESS}
                    </Button>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
      {!join.loading && !toAsk.length && (
        <Jersey me={me} number={me?.numeral} />
      )}
      {me?.personId && <ClaimRows person={me} />}
      <Foot className="stride-join__foot">
        <FindIce main sign={<Compass aria-hidden />} />
        <Actions>
          <CalendarLink />
          <Link
            className={ACTION}
            to={playerPaths.me}
            search={clubSearch(scope.guild)}
          >
            {inAction(<UserRound aria-hidden />, "My profile")}
          </Link>
          <RinkGuide team={ice} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Ice />
    </>
  );
}

function CalendarLink() {
  const { guild } = useWorkspace();
  return (
    <Link
      className={ACTION}
      to={playerPaths.schedule}
      search={clubSearch(guild)}
    >
      {inAction(<CalendarDays aria-hidden />, "Calendar")}
    </Link>
  );
}

function RinkGuide({ team }: { team: boolean }) {
  const scope = useWorkspace();
  if (!team && !moduleOn(scope, "stick-puck")) return null;
  return (
    <Link
      className={ACTION}
      to={playerPaths.rinks}
      search={(current) => scopedSearch(current, scope.guild, {})}
    >
      {inAction(<MapIcon aria-hidden />, "Rink guide")}
    </Link>
  );
}

function Ice() {
  const { data, now } = useHome();
  const scope = useWorkspace();
  const ice =
    moduleOn(scope, "stick-puck") &&
    data.availableIce?.some(({ startsAt }) => startsAt > now);
  // Somebody who only fills in has no team here and still played last night.
  if (!ice && !data.lastGame) return null;
  return (
    <Touches of="join" title={ice ? "Ice Times" : "Results"} paint="snow">
      {ice && <IceNear />}
      <LastGame />
    </Touches>
  );
}
