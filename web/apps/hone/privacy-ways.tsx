import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Button } from "../../../packages/ui/src";
import { HONE_PRIVACY, HONE_PRIVACY_CHANGED, PRIVACY } from "../../../src/copy";
import { playerPaths } from "../../routes";
import { scopedSearch } from "../../workspace";
import { SettingsRow } from "../player/settings-panel";
import style from "./privacy.css?url";
import { privacyChanged, privacyQuery } from "./privacy-read";

/** At the foot of the Hone+ home: the way to the addendum, or the word that it changed. */
export function PrivacyFoot({
  guild,
  staff,
  open,
}: {
  guild: string;
  staff: boolean;
  open: () => void;
}) {
  const { data } = useQuery(privacyQuery(guild, staff));
  return (
    // The place is held, so that the answer moves nothing.
    <div className="hone-privacy-way">
      <link rel="stylesheet" href={style} precedence="hone" />
      {data &&
        (privacyChanged(data) ? (
          <div className="hone-privacy-way__changed" role="status">
            <p>{HONE_PRIVACY_CHANGED}</p>
            <Button onClick={open}>Read</Button>
          </div>
        ) : (
          <button
            type="button"
            className="hone-privacy-way__link"
            onClick={open}
          >
            {PRIVACY}
          </button>
        ))}
    </div>
  );
}

/** The row of Settings, in Stride and in Rally. */
export function PrivacyRow({
  guild,
  staff,
}: {
  guild: string;
  staff: boolean;
}) {
  const { data } = useQuery(privacyQuery(guild, staff));
  const current = useSearch({ strict: false });
  if (!data) return null;
  return (
    <SettingsRow
      name={HONE_PRIVACY}
      sign="privacy"
      open={
        <Link
          to={staff ? "/apps/gameday/team/$view" : playerPaths.hone}
          params={staff ? { view: "hone" } : {}}
          search={{
            ...scopedSearch(current, guild, {
              team: current.team,
              section: "privacy",
            }),
            side: undefined,
          }}
        />
      }
    />
  );
}
