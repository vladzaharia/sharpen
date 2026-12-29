import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button, ListRow, RowList } from "../../../packages/ui/src";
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
          <RowList label={PRIVACY} cells={{ fact: true }}>
            <ListRow
              open={<button type="button" onClick={open} />}
              name={PRIVACY}
              fact={<ChevronRight aria-hidden />}
            />
          </RowList>
        ))}
    </div>
  );
}

/** Whether it is known if Settings has this row, so that it is drawn with the others. Once known
 * it stays so: a refusal that is asked for again takes no row away. */
export function usePrivacyKnown(guild: string, staff: boolean, asks: boolean) {
  const [known, setKnown] = useState(false);
  const { isPending, isPaused, failureCount } = useQuery({
    ...privacyQuery(guild, staff),
    enabled: asks,
  });
  if (!known && asks && (!isPending || isPaused || failureCount > 0))
    setKnown(true);
  return known || !asks;
}

/** The row of Settings, in Stride and in Rally. */
export function PrivacyRow({
  guild,
  staff,
  beside = false,
}: {
  guild: string;
  staff: boolean;
  /** Settings opens it beside the page, like its other rows. */
  beside?: boolean;
}) {
  // `usePrivacyKnown` has asked: a refusal is not asked for again.
  const { data } = useQuery({
    ...privacyQuery(guild, staff),
    retryOnMount: false,
  });
  const current = useSearch({ strict: false });
  if (!data) return null;
  if (beside) return <SettingsRow panel="hone-privacy" />;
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
