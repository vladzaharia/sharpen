import { UserRound } from "lucide-react";
import { appHref } from "../../client";
import { playerPaths } from "../../routes";
import type { Server } from "../apps";
import { AccountCenter } from "./center";
import { ClubRack } from "./choices";
import { AccountPageDoor, PhoneDoor, ProfileDoor, SignOutDoor } from "./doors";
import { Doors, StripeFace } from "./parts";

export function HomeAccount({
  clubs,
  selected,
  onSelect,
}: {
  clubs: readonly Server[];
  selected?: Server;
  onSelect: (id: string) => void;
}) {
  const guild = selected?.guildId ?? "";
  const identity = selected?.identity;
  return (
    <AccountCenter
      current={guild}
      name={identity?.name}
      number={identity?.number}
      servers={clubs}
    >
      {selected && !identity && (
        <a
          className="account__stripe"
          href={appHref(
            `${playerPaths.profile}?${new URLSearchParams({ guild })}`,
          )}
          data-paint="accent"
          data-on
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
        <AccountPageDoor />
        <SignOutDoor />
        <PhoneDoor />
      </Doors>
    </AccountCenter>
  );
}
