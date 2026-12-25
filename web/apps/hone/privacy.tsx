import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Failure, Pending } from "../../../packages/ui/src";
import { HONE_PRIVACY } from "../../../src/copy";
import { ApiError, post } from "../../client";
import { Frame } from "./learn/frame";
import style from "./privacy.css?url";
import { type HonePrivacy, privacyPath, privacyQuery } from "./privacy-read";

const HEAD = { id: "hone.privacy", title: HONE_PRIVACY };

/** The addendum, to be read. Opening it marks the version on the screen as seen. */
export function PrivacyPage({
  guild,
  staff,
  csrf,
  onBack,
}: {
  guild: string;
  staff: boolean;
  /** The one the page already holds. Without it nothing is marked. */
  csrf?: string;
  onBack: () => void;
}) {
  const client = useQueryClient();
  const options = privacyQuery(guild, staff);
  const query = useQuery(options);
  const sent = useRef(0);
  const unseen =
    query.data && (query.data.seen ?? 0) < query.data.version
      ? query.data.version
      : 0;
  useEffect(() => {
    if (!unseen || !csrf || sent.current === unseen || !navigator.onLine)
      return;
    sent.current = unseen;
    post<HonePrivacy>(privacyPath(staff), guild, csrf, {
      version: unseen,
    }).then(
      (saved) =>
        client.setQueryData(privacyQuery(guild, staff).queryKey, saved),
      // Not marked, so the notice stays and the next visit sends it again.
      () => {},
    );
  }, [unseen, csrf, guild, staff, client]);
  const refused =
    query.error instanceof ApiError &&
    query.error.status >= 400 &&
    query.error.status < 500;
  return (
    <Frame
      head={HEAD}
      busy={false}
      onBack={onBack}
      below={
        <div className="hone-privacy">
          <link rel="stylesheet" href={style} precedence="hone" />
          {query.data ? (
            query.data.parts.map(({ title, lines }) => (
              <section key={title}>
                <h2>{title}</h2>
                {lines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </section>
            ))
          ) : query.error || query.isPaused ? (
            <Failure
              error={
                refused && query.error
                  ? query.error
                  : `Couldn’t load ${HONE_PRIVACY}`
              }
              retry={() => void query.refetch()}
            />
          ) : (
            <Pending />
          )}
        </div>
      }
    >
      {null}
    </Frame>
  );
}
