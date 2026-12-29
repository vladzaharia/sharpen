import { useQuery } from "@tanstack/react-query";
import { BookOpenText, LockKeyhole } from "lucide-react";
import { Button } from "../../../../packages/ui/src";
import { HONE_PRIVACY_CHANGED, PRIVACY } from "../../../../src/copy";
import { appHref } from "../../../client";
import { ExternalLink } from "../../../workspace";
import type { HomeProps } from "../hub";
import { privacyChanged, privacyQuery } from "../privacy-read";

/** The guide and the addendum, or the word that it changed. */
export function About({
  data: { guildId },
  staff,
  go,
}: Pick<HomeProps, "staff" | "go"> & {
  data: Pick<HomeProps["data"], "guildId">;
}) {
  const { data } = useQuery(privacyQuery(guildId, staff));
  const open = () => go("privacy");
  return (
    <div className="hone-overview__about">
      <ExternalLink
        href={appHref(`/docs/hone+/${staff ? "captain" : "player"}`)}
      >
        <BookOpenText aria-hidden /> Hone+ guide
      </ExternalLink>
      <button type="button" onClick={open}>
        <LockKeyhole aria-hidden /> {PRIVACY}
      </button>
      {data && privacyChanged(data) && (
        <div className="hone-overview__changed" role="status">
          <p>{HONE_PRIVACY_CHANGED}</p>
          <Button onClick={open}>Read</Button>
        </div>
      )}
    </div>
  );
}
