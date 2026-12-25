import { Link, useSearch } from "@tanstack/react-router";
import { QrCode, Send } from "lucide-react";
import { SESSION_POSTS } from "../../../src/copy";
import { officeAccess } from "../../../src/core/office";
import { appHref, embedded, type Server } from "../../client";
import { grindPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  AccountPageDoor,
  DoorFace,
  door,
  PhoneDoor,
  ProfileDoor,
} from "./doors";
import { Doors } from "./parts";
import { StaffAccount } from "./staff";

export function GrindAccount({
  servers,
  onSelect,
  scanning,
}: {
  servers: readonly Server[];
  onSelect: (id: string) => void;
  /** With the camera open nothing leads away from the pair in hand. */
  scanning: boolean;
}) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const kept = scopedSearch(search, scope.guild);
  return (
    <StaffAccount servers={scanning ? [] : servers} onSelect={onSelect}>
      {(registered) => (
        <>
          <Doors>
            {!embedded && officeAccess(scope).sharpening && (
              <a
                className={door}
                href={appHref(
                  `/settings/sharpening?${new URLSearchParams({ guild: scope.guild, part: "posts" })}`,
                )}
              >
                <DoorFace sign={<Send />} name={SESSION_POSTS} />
              </a>
            )}
            {(embedded || registered) && <ProfileDoor />}
            <AccountPageDoor />
            <PhoneDoor />
          </Doors>
        </>
      )}
    </StaffAccount>
  );
}
