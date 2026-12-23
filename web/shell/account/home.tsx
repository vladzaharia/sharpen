import { Link, useSearch } from "@tanstack/react-router";
import { UserRound } from "lucide-react";
import { MY_PROFILE } from "../../../src/copy";
import { appHref } from "../../client";
import { playerPaths } from "../../routes";
import { scopedSearch } from "../../workspace";
import type { Server } from "../apps";
import { AccountCenter } from "./center";
import { ClubRack } from "./choices";
import {
  AccountPageDoor,
  DoorFace,
  door,
  PhoneDoor,
  ProfileDoor,
  SignOutDoor,
} from "./doors";
import { Doors, StripeFace } from "./parts";
import { homeProfile } from "./words";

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
  const search = useSearch({ strict: false });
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
        <a
          className="shell-account__stripe"
          href={appHref(
            `${playerPaths.home}?${new URLSearchParams({ guild, side: "profile" })}`,
          )}
          data-paint="accent"
        >
          <StripeFace
            sign={<UserRound size={25} strokeWidth={2.4} />}
            name="Register"
          />
        </a>
      )}
      {identity && clubs.length > 1 && (
        <ClubRack
          clubs={clubs}
          current={guild}
          onChoose={(id) => id !== guild && onSelect(id)}
        />
      )}
      <Doors>
        {identity && <ProfileDoor />}
        {profile === "profile" && (
          <Link
            className={door}
            to="/profile"
            search={scopedSearch(search, guild)}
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
