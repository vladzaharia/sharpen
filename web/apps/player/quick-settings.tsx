import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Settings } from "lucide-react";
import { useMemo, useState } from "react";
import { appsQuery, embedded, rememberServer } from "../../client";
import { playerPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AccountCenter, type TeamPicker } from "../account-center";
import { rememberRun, runKey, storedRun } from "../run";
import type { MyTeam, PlayerMe, Read } from "./api";
import { CoachingSettings } from "./coaching-setting";
import type { PlayerHeader } from "./header";
import { SubAvailability } from "./sub-availability";

type Owner = Pick<
  Read<PlayerMe>,
  "personId" | "guildId" | "teams" | "timeZone" | "serverClock"
>;
const teamKey = (me: Pick<Owner, "personId" | "guildId">) =>
  runKey("player", `club-${me.personId}`, me.guildId);

export const ALL_TEAMS = { id: "all", name: "All teams" };

/** The default for team tools never hides a commitment from Home. */
export function preferredTeam(me?: Owner) {
  return me?.personId
    ? storedRun(
        teamKey(me),
        (id) => me.teams.find((team) => team.id === id),
        me.timeZone,
        me.serverClock,
      )
    : undefined;
}

export function usePreferredTeam(me?: Owner) {
  const key = me?.personId ? teamKey(me) : undefined;
  const stored = useMemo(() => preferredTeam(me), [me]);
  // The selection also works when this window disallows storage.
  const [pick, choose] = useState<{ key: string; id?: string }>();
  return {
    preferred:
      key && pick?.key === key
        ? me?.teams.find((team) => team.id === pick.id)
        : stored,
    select(id?: string) {
      if (!key || !me) return;
      choose({ key, id });
      rememberRun(key, id, me.timeZone, me.serverClock);
    },
  };
}

export function PlayerAccount({
  me,
  header,
  number,
  current,
  onTeam,
  teamPicker,
  onHone,
  inGame,
}: {
  me?: Read<PlayerMe>;
  header?: PlayerHeader;
  number?: string;
  current?: MyTeam;
  onTeam: (id?: string) => void;
  teamPicker?: TeamPicker;
  onHone: boolean;
  inGame: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const apps = useQuery(appsQuery());
  const clubs =
    !embedded && apps.isSuccess
      ? apps.data.apps.find((app) => app.id === "player")?.servers
      : undefined;
  const ready = me?.registered && me.personId;
  const combined = !onHone && !inGame && (header?.teams.length ?? 0) > 1;
  const teams =
    teamPicker ??
    (header?.teams.length
      ? {
          current: current ?? (combined ? ALL_TEAMS : undefined),
          choices: combined ? [ALL_TEAMS, ...header.teams] : header.teams,
          select(id: string, close: () => void) {
            onTeam(id === ALL_TEAMS.id ? undefined : id);
            if (!onHone && !inGame) {
              close();
              return;
            }
            void navigate({
              to: onHone ? playerPaths.hone : playerPaths.games,
              search: scopedSearch(search, guild, { team: id }),
              replace: true,
            });
          },
        }
      : undefined);
  return (
    <AccountCenter
      app="player"
      name={header?.name}
      number={number}
      servers={clubs ?? []}
      teams={teams}
      onServer={(id) => {
        rememberServer(id);
        void navigate({
          to: playerPaths.home,
          search: scopedSearch(search, id),
          replace: true,
        });
      }}
    >
      {ready && me.prefs && me.prefs.subRequests !== "off" && (
        <SubAvailability key={me.personId} data={me} compact />
      )}
      {ready && <CoachingSettings data={me} quick={{ team: current?.id }} />}
      <Link
        className="account-action"
        to={playerPaths.settings}
        search={scopedSearch(search, guild)}
        replace
      >
        <Settings size={20} aria-hidden /> Settings
      </Link>
    </AccountCenter>
  );
}
