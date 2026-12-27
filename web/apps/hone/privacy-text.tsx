import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Failure, Pending } from "../../../packages/ui/src";
import { HONE_PRIVACY } from "../../../src/copy";
import { ApiError, post } from "../../client";
import style from "./privacy.css?url";
import {
  type HonePrivacy,
  markPrivacySeen,
  privacyPath,
  privacyQuery,
} from "./privacy-read";

const ADDRESS = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/;

/** A line as it was written. An address in it can be pressed. */
const Line = ({ children }: { children: string }) => (
  <p>
    {children.split(ADDRESS).map((part) =>
      ADDRESS.test(part) ? (
        <a key={part} href={`mailto:${part}`}>
          {part}
        </a>
      ) : (
        part
      ),
    )}
  </p>
);

/** The addendum, to be read. Opening it marks the version on the screen as seen. */
export function PrivacyText({
  guild,
  staff,
  csrf,
}: {
  guild: string;
  staff: boolean;
  /** The one the page already holds. Without it nothing is marked. */
  csrf?: string;
}) {
  const client = useQueryClient();
  const options = privacyQuery(guild, staff);
  const query = useQuery(options);
  const sent = useRef(0);
  const data = query.data;
  useEffect(() => {
    if (!csrf || !navigator.onLine) return;
    markPrivacySeen(data, sent, (version) => {
      post<HonePrivacy>(privacyPath(staff), guild, csrf, { version }).then(
        (saved) =>
          client.setQueryData(privacyQuery(guild, staff).queryKey, saved),
        // Not marked, so the notice stays and the next visit sends it again.
        () => {},
      );
    });
  }, [data, csrf, guild, staff, client]);
  const refused =
    query.error instanceof ApiError &&
    query.error.status >= 400 &&
    query.error.status < 500;
  return (
    <div className="hone-privacy">
      <link rel="stylesheet" href={style} precedence="hone" />
      {query.data ? (
        query.data.parts.map(({ title, lines }) => (
          <section key={title}>
            <h2>{title}</h2>
            {lines.map((line) => (
              <Line key={line}>{line}</Line>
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
  );
}
