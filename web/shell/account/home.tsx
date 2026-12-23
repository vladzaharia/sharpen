import { Link } from "@tanstack/react-router";
import { UserRound } from "lucide-react";
import { MY_PROFILE } from "../../../src/copy";
import { homeSide, preloadProfile } from "../../apps/home/sides";
import type { Server } from "../apps";
import { AccountCenter } from "./center";
import { ClubRack } from "./choices";
import {
  AccountPageDoor,
  DoorFace,
  door,
  PhoneDoor,
  SignOutDoor,
} from "./doors";
import { Doors, StripeFace } from "./parts";
import { homeProfile } from "./words";

/** The side takes the account's history entry and closes it: a side written over an entry
 * would else keep what that entry holds. */
const fromAccount = {
  replace: true,
  state: (entry: object) => ({ ...entry, headerMenu: undefined }),
} as const;

export function HomeAccount({
  clubs,
  selected,
  requested,
  onSelect,
}: {
  clubs: readonly Server[];
  selected?: Server & { rows: readonly { app: { id: string } }[] };
  /** The club asked for, also when the list lacks it. */
  requested?: string;
  onSelect: (id: string) => void;
}) {
  const guild = selected?.guildId ?? requested ?? "";
  const identity = selected?.identity;
  const profile = selected && !identity && homeProfile(selected.rows);
  return (
    <AccountCenter
      current={guild}
      name={identity?.name}
      number={identity?.number}
      team={
        identity?.jersey && {
          id: guild,
          name: selected?.name ?? "",
          jerseyColors: identity.jersey.jerseyColors,
        }
      }
      servers={clubs}
    >
      {profile === "register" && (
        <Link
          className="shell-account__stripe"
          {...homeSide("profile", guild)}
          {...preloadProfile}
          {...fromAccount}
          data-paint="accent"
        >
          <StripeFace
            sign={<UserRound size={25} strokeWidth={2.4} />}
            name="Register"
          />
        </Link>
      )}
      {identity && clubs.length > 1 && (
        <ClubRack
          clubs={clubs}
          current={guild}
          onChoose={(id) => id !== guild && onSelect(id)}
        />
      )}
      <Doors>
        {(identity || profile === "profile") && (
          <Link
            className={door}
            {...homeSide("profile", guild)}
            {...preloadProfile}
            {...fromAccount}
          >
            <DoorFace sign={<UserRound />} name={MY_PROFILE} />
          </Link>
        )}
        <AccountPageDoor />
        <SignOutDoor />
        <PhoneDoor />
      </Doors>
    </AccountCenter>
  );
}
