import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { LayoutGrid, LogOut, Smartphone, Tablet } from "lucide-react";
import type { ReactElement } from "react";
import { MY_APPS, MY_PROFILE } from "../../../src/copy";
import { replaceEntry } from "../../apps/directory";
import { embedded } from "../../client";
import { appWindow } from "../../hosts";
import {
  homeAccountHref,
  ownProfileDoor,
  personalHref,
  useOwnProfilePath,
} from "../../own-profile";
import { playerPaths } from "../../routes";
import { scopedSearch, useSignOut } from "../../workspace";
import { SideLink } from "../area";
import { Sign } from "../sign";
import { useRoom } from "./context";
import { needsSignal, usePhoneRows } from "./phone";
import { deviceName } from "./words";

export const door = "shell-account__door";

/** The side takes the account's history entry and closes it: a side written over an entry
 * would else keep what that entry holds. */
export const fromAccount = {
  replace: true,
  state: (entry: object) => ({ ...entry, headerMenu: undefined }),
} as const;

/** What a door shows: its sign over its name. */
export const DoorFace = ({
  sign,
  name,
}: {
  sign: ReactElement;
  name: string;
}) => (
  <>
    <span aria-hidden>{sign}</span>
    {name}
  </>
);

export function ProfileDoor({ app }: { app?: "player" }) {
  const { guild } = useRoom();
  const own = useOwnProfilePath(guild);
  const search = useSearch({ strict: false });
  const { pathname } = useLocation();
  const face = <DoorFace sign={<Sign of="profile" />} name={MY_PROFILE} />;
  if (app || embedded)
    return (
      <Link
        className={door}
        {...(app
          ? {
              to: playerPaths.me,
              search: { ...scopedSearch(search, guild), side: undefined },
            }
          : ownProfileDoor(
              own === playerPaths.me,
              guild,
              scopedSearch(search, guild),
              pathname,
            ))}
        replace
      >
        {face}
      </Link>
    );
  return (
    <a
      className={door}
      href={personalHref(
        guild,
        `${playerPaths.me}?${new URLSearchParams({ guild })}`,
      )}
    >
      {face}
    </a>
  );
}

/** The installed apps keep their person in the app: the account is in their settings. */
export function AccountPageDoor({
  rally,
  stride,
}: {
  rally?: { team?: string };
  stride?: boolean;
}) {
  const { guild } = useRoom();
  const search = useSearch({ strict: false });
  const face = <DoorFace sign={<Sign of="account" />} name="Account" />;
  if (embedded) return null;
  if (stride && appWindow())
    return (
      <SideLink className={door} side="account" {...fromAccount}>
        {face}
      </SideLink>
    );
  if (rally && appWindow())
    return rally.team ? (
      <Link
        className={door}
        to="/apps/gameday/team/$view"
        params={{ view: "settings" }}
        search={scopedSearch(search, guild, {
          team: rally.team,
          tab: "account",
        })}
        replace
      >
        {face}
      </Link>
    ) : null;
  return (
    <a
      className={door}
      href={homeAccountHref(guild)}
      onClick={needsSignal("Account needs a signal")}
    >
      {face}
    </a>
  );
}

/** With one app the header has no menu, and this is the way to all of them. */
export function AppsDoor() {
  const { guild } = useRoom();
  const search = useSearch({ strict: false });
  return (
    <Link
      className={door}
      to="/apps"
      search={scopedSearch(search, guild, { from: "app" })}
      replace
      onClick={replaceEntry}
    >
      <DoorFace sign={<LayoutGrid />} name={MY_APPS} />
    </Link>
  );
}

export function SignOutDoor() {
  const { pending, signOut } = useSignOut();
  if (embedded) return null;
  return (
    <button
      type="button"
      className={door}
      disabled={pending}
      onClick={() => void signOut()}
    >
      <DoorFace sign={<LogOut />} name="Sign out" />
    </button>
  );
}

const coarse = () => matchMedia("(pointer: coarse)").matches;
export const thisDevice = () =>
  deviceName(coarse(), Math.min(innerWidth, innerHeight));

/** Only for something held in the hand, with something behind it, and not inside Discord. */
export function PhoneDoor({ more = false }: { more?: boolean }) {
  const room = useRoom();
  const { some } = usePhoneRows();
  const held = coarse() || innerWidth < 768 || appWindow();
  if (embedded || !held || !(some || more)) return null;
  const name = thisDevice();
  return (
    <button
      type="button"
      className={door}
      aria-expanded={room.view === "phone"}
      onClick={() => room.open("phone")}
    >
      <DoorFace
        sign={name === "This tablet" ? <Tablet /> : <Smartphone />}
        name={name}
      />
    </button>
  );
}
