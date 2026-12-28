import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  EyeOff,
  Film,
  GraduationCap,
  Hash,
  LockKeyhole,
  type LucideIcon,
  Mail,
  Users,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { Failure, Pending } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { HONE_PRIVACY } from "../../../src/copy";
import { ApiError, post } from "../../client";
import { plusPaint } from "./film";
import { FilmStyles } from "./film/styles";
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

/** The sign of a part, by a word of its title. */
const signs: [RegExp, LucideIcon][] = [
  [/film/i, Film],
  [/keep/i, Archive],
  [/teach/i, GraduationCap],
  [/count/i, Hash],
  [/^who/i, Users],
  [/face/i, EyeOff],
];

type Part = HonePrivacy["parts"][number];

/** The first part is the headline, the last with an address starts the mail,
 * and those between are painted rows. */
function Parts({ parts }: { parts: Part[] }) {
  const asks = parts.findLastIndex(({ lines }) =>
    lines.some((line) => ADDRESS.test(line)),
  );
  return parts.map(({ title, lines }, index) => {
    const address =
      index === asks &&
      lines.map((line) => ADDRESS.exec(line)?.[0]).find(Boolean);
    const at = address ? "ask" : index ? undefined : "lead";
    const Sign =
      signs.find(([word]) => word.test(title))?.[1] ??
      (address ? Mail : LockKeyhole);
    return (
      <section
        key={title}
        data-at={at}
        data-paint={at && (address ? "snow" : plusPaint)}
      >
        {!at && (
          <span className="hone-privacy__sign">
            <Sign aria-hidden />
          </span>
        )}
        <h2>{title}</h2>
        {lines.map((line) =>
          address ? <p key={line}>{line}</p> : <Line key={line}>{line}</Line>,
        )}
        {address && (
          <a
            className={buttonClass({ variant: "primary" })}
            href={`mailto:${address}`}
          >
            <Mail aria-hidden />
            Email {address}
          </a>
        )}
      </section>
    );
  });
}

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
    <div className="hone-privacy" data-top="ground">
      <FilmStyles href={style} />
      {query.data ? (
        <Parts parts={query.data.parts} />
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
