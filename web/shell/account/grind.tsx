import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CircleDot, QrCode, Send } from "lucide-react";
import { SESSION_POSTS } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { officeAccess } from "../../../src/core/office";
import { available } from "../../apps/sharpening/stock";
import { appHref, dashboardQuery, embedded, type Server } from "../../client";
import { grindPaths } from "../../routes";
import { RingImage } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  AccountPageDoor,
  DoorFace,
  door,
  PhoneDoor,
  ProfileDoor,
} from "./doors";
import { Doors, StripeFace } from "./parts";
import { StaffAccount } from "./staff";

function Offered() {
  const { guild } = useWorkspace();
  const stock = useQuery(dashboardQuery(guild));
  if (!stock.isSuccess) return null;
  const rings = stock.data.hollows.filter(available);
  return (
    <>
      <span className="shell-account__rings" aria-hidden>
        {rings.slice(0, 5).map((ring) => (
          <RingImage key={ring.id} ring={ring} size={24} />
        ))}
      </span>
      {rings.length} on offer
    </>
  );
}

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
          {!scanning && moduleOn(scope, "sharpening") && (
            <div className="shell-account__stripes">
              <Link
                className="shell-account__stripe"
                data-paint="accent"
                to={grindPaths.hollows}
                search={kept}
                replace
              >
                <StripeFace
                  sign={<CircleDot size={26} strokeWidth={2.4} />}
                  name="Hollows"
                  fact={<Offered />}
                />
              </Link>
              <Link
                className="shell-account__stripe"
                data-paint="accent"
                to={grindPaths.labels}
                search={kept}
                replace
              >
                <StripeFace
                  sign={<QrCode size={26} strokeWidth={2.4} />}
                  name="Labels"
                />
              </Link>
            </div>
          )}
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
