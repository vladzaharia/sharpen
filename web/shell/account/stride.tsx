import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { IceSkate, Settings, UserRound } from "lucide-react";
import { moduleOn } from "../../../src/core/module-registry";
import type { PlayerMe, Read } from "../../apps/player/api";
import type { PlayerHeader } from "../../apps/player/header";
import { ALL_TEAMS } from "../../apps/player/preferred-team";
import { appsQuery, embedded, rememberServer } from "../../client";
import { playerPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import { SideLink } from "../area";
import { AccountCenter } from "./center";
import type { Club, TeamPicker } from "./choices";
import {
  AccountPageDoor,
  DoorFace,
  door,
  fromAccount,
  PhoneDoor,
  ProfileDoor,
  SignOutDoor,
} from "./doors";
import { GoaliesBlock } from "./goalies";
import { Doors, Lost, StripeFace } from "./parts";
import { SubBlock } from "./sub";

export function PlayerAccount({
  me,
  header,
  number,
  current,
  onTeam,
  teamPicker,
  onHone,
  inGame,
  registered,
  sharpening,
  onRetry,
}: {
  me?: Read<PlayerMe>;
  header?: PlayerHeader;
  number?: string | null;
  current?: Club;
  onTeam: (id?: string) => void;
  teamPicker?: TeamPicker;
  onHone: boolean;
  inGame: boolean;
  /** Undefined until it is read. */
  registered?: boolean;
  /** Whether this club sharpens skates. */
  sharpening: boolean;
  /** Only when the teams could not be read. */
  onRetry?: () => void;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const apps = useQuery(appsQuery());
  const clubs =
    !embedded && apps.isSuccess
      ? apps.data.apps.find((app) => app.id === "player")?.servers
      : undefined;
  const ready = me?.registered && me.personId;
  const own = header?.teams;
  const combined = !onHone && !inGame && (own?.length ?? 0) > 1;
  const teams =
    teamPicker ??
    (own?.length
      ? {
          current: current ?? (combined ? ALL_TEAMS : undefined),
          choices: combined ? [ALL_TEAMS, ...own] : own,
          select(id: string) {
            onTeam(id === ALL_TEAMS.id ? undefined : id);
            if (onHone || inGame)
              void navigate({
                to: onHone ? playerPaths.hone : playerPaths.games,
                search: scopedSearch(search, guild, { team: id }),
                replace: true,
              });
          },
        }
      : undefined);
  const settings = (
    <SideLink className={door} side="settings" {...fromAccount}>
      <DoorFace sign={<Settings />} name="Settings" />
    </SideLink>
  );
  const skates = sharpening && (
    <Link
      className={door}
      to={playerPaths.sharpening}
      search={scopedSearch(search, guild)}
      replace
    >
      <DoorFace sign={<IceSkate />} name="My skates" />
    </Link>
  );
  // A club without teams has no settings, so its account ends with Sign out.
  const teamless =
    !moduleOn(scope, "team") || (registered && own && !own.length);
  return (
    <AccountCenter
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
      {onRetry && <Lost what="Couldn’t load teams." onRetry={onRetry} />}
      {registered === false && (
        <Link
          className="shell-account__stripe"
          to={playerPaths.me}
          search={{ ...scopedSearch(search, scope.guild), side: undefined }}
          replace
          data-paint="accent"
        >
          <StripeFace
            sign={<UserRound size={25} strokeWidth={2.4} />}
            name="Register"
          />
        </Link>
      )}
      {ready && <SubBlock key={me.personId} data={me} />}
      {ready && (
        <GoaliesBlock
          data={me}
          team={current?.id === ALL_TEAMS.id ? undefined : current?.id}
        />
      )}
      <Doors>
        {registered !== false && <ProfileDoor app="player" />}
        {registered !== false && skates}
        {!teamless && settings}
        <AccountPageDoor stride />
        {teamless && <SignOutDoor />}
        <PhoneDoor />
      </Doors>
    </AccountCenter>
  );
}
