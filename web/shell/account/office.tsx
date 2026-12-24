import { Link, useLocation, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { MY_PROFILE } from "../../../src/copy";
import { officeAccess } from "../../../src/core/office";
import type { Server } from "../../client";
import { ownProfileDoor } from "../../own-profile";
import { playerPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import { Sign } from "../sign";
import { type TeamPicker, TeamStripes } from "./choices";
import {
  AccountPageDoor,
  DoorFace,
  door,
  PhoneDoor,
  SignOutDoor,
} from "./doors";
import { Doors } from "./parts";
import { StaffAccount } from "./staff";

function Shown({ page, ...teams }: TeamPicker & { page: string }) {
  return (
    <section className="shell-account__shown" aria-labelledby="account-shown">
      <h2 id="account-shown">Show on {page}</h2>
      <TeamStripes {...teams} onChoose={(id) => teams.select(id, () => {})} />
    </section>
  );
}

export function OfficeAccount({
  servers,
  onSelect,
  shown,
  profile,
  children,
}: {
  servers: readonly Server[];
  onSelect: (id: string) => void;
  /** The team a list of the office is narrowed to. */
  shown?: TeamPicker & { page: string };
  profile?: string;
  /** Doors of the office alone. */
  children?: ReactNode;
}) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname } = useLocation();
  const kept = scopedSearch(search, scope.guild);
  return (
    <StaffAccount servers={servers} onSelect={onSelect}>
      {() => (
        <>
          {shown && <Shown {...shown} />}
          <Doors>
            {officeAccess(scope).server && (
              <Link className={door} to="/settings" replace search={kept}>
                <DoorFace
                  sign={<Sign of="settings" />}
                  name="Server settings"
                />
              </Link>
            )}
            {profile && (
              <Link
                className={door}
                {...ownProfileDoor(
                  profile === playerPaths.profile,
                  scope.guild,
                  kept,
                  pathname,
                )}
                replace
                preload={false}
              >
                <DoorFace sign={<Sign of="profile" />} name={MY_PROFILE} />
              </Link>
            )}
            {children}
            <AccountPageDoor />
            <SignOutDoor />
            <PhoneDoor />
          </Doors>
        </>
      )}
    </StaffAccount>
  );
}
