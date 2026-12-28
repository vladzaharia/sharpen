import type { UseQueryResult } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { TriangleAlert, WifiOff } from "lucide-react";
import { type ReactElement, type ReactNode, useSyncExternalStore } from "react";
import { Button, Empty } from "../../../packages/ui/src";
import { couldntLoad } from "../../../src/copy";
import { ApiError } from "../../client";
import { QueryFailure } from "../../dashboard";
import { accessRefused } from "../../query-client";
import type { Meaning } from "../../shell/meanings";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { useRecoveryFocus } from "../../ui";
import { SignIn, scopedSearch, useWorkspace } from "../../workspace";
import css from "./states.css?url";

/** A list with nothing in it yet, where the list will stand: the page's own sign, the fact and the
 * one button that starts the list. The head keeps none meanwhile. A list that a filter
 * emptied is an `Empty` with "Clear filters" instead. */
export function EmptyPage({
  sign,
  action,
  children,
}: {
  /** The sign that the head bears. */
  sign: ReactElement;
  action?: ReactNode;
  /** The fact, without a full stop. A side whose title says it already leaves it out. */
  children?: string;
}) {
  return (
    <div className="office-states__empty">
      <Styles href={css} />
      <span className="office-states__sign" aria-hidden="true">
        {sign}
      </span>
      {children ? (
        <Empty poster action={action}>
          {children}
        </Empty>
      ) : (
        action && <div className="empty">{action}</div>
      )}
    </div>
  );
}

/** The first read of a list, under a head that stands already: rows as high as those that come. */
export function LoadingRows({
  what,
  rows = 6,
}: {
  /** What comes, within a sentence, such as "games". */
  what: string;
  rows?: number;
}) {
  return (
    <div className="office-states__rows" role="status" aria-busy="true">
      <Styles href={css} />
      <span className="sr-only">Loading {what}</span>
      {Array.from({ length: rows }, (_, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows that stand for nothing yet
        <span className="office-states__row" aria-hidden="true" key={row}>
          <i />
          <i />
        </span>
      ))}
    </div>
  );
}

/** Around a whole page whose name is not known before its read: a bone stands in the heading's
 * place, so that no other name is there first. */
export function NameComing({ children }: { children: ReactNode }) {
  return (
    <div className="office-states__coming" aria-busy="true">
      {children}
    </div>
  );
}

/** The sign of what did not come, as its own page bears it. */
const SIGNS: Record<string, Meaning> = {
  accounts: "people",
  "app versions": "appVersions",
  "both players": "people",
  credits: "credits",
  games: "games",
  labels: "labels",
  leagues: "league",
  messages: "messages",
  people: "members",
  promotions: "offers",
  comments: "ratings",
  ratings: "ratings",
  reports: "numbers",
  roles: "roles",
  rulebooks: "rulebooks",
  rules: "rulebook",
  servers: "servers",
  sessions: "calendar",
  settings: "settings",
  suspensions: "suspensions",
  "sync history": "past",
  teams: "teams",
  "the account": "account",
  "the audit": "past",
  "the complaint": "complaints",
  "the game": "games",
  "the league": "league",
  "the profile": "profile",
  "the record": "suspensions",
  "the request": "requests",
  "the rink schedule": "rinks",
  "the season": "seasons",
  "the server": "servers",
  "the session": "calendar",
  "the team": "teams",
  "this person": "profile",
  "this player": "profile",
  "this week": "week",
};

const onSignal = (change: () => void) => {
  addEventListener("online", change);
  addEventListener("offline", change);
  return () => {
    removeEventListener("online", change);
    removeEventListener("offline", change);
  };
};

/** A read that brought nothing, in the form of an empty page: the sign, "Couldn’t load games" and
 * "Try again". A refusal keeps the server's own words. `action` is the way on; a session that
 * ended offers Sign in instead of it, unless `accessAction` says otherwise. */
export function FailedRead({
  what,
  error,
  retry,
  action,
  accessAction,
  strip,
}: {
  /** What did not come, within a sentence, such as "games". */
  what: string;
  error?: Error | null;
  retry?: () => void;
  action?: ReactNode;
  accessAction?: ReactNode;
  /** One line, where older content or the rest of a form stands beside it. */
  strip?: boolean;
}) {
  const refused = !!error && accessRefused(error);
  const root = useRecoveryFocus(refused && !strip);
  const { guild, server } = useWorkspace();
  const search = useSearch({ strict: false });
  const online = useSyncExternalStore(
    onSignal,
    () => navigator.onLine,
    () => true,
  );
  if (strip)
    return (
      <div className="office-states__strip">
        <Styles href={css} />
        <QueryFailure
          error={refused ? error : new Error(couldntLoad(what))}
          retry={retry}
          action={action}
          accessAction={accessAction}
        />
      </div>
    );
  // "Try again" cannot open what is refused: the way back stands there.
  const way = refused
    ? (accessAction ??
      (error instanceof ApiError && error.status === 401 ? (
        <SignIn />
      ) : (
        (action ?? (
          <Link
            className="button button--secondary"
            to="/apps"
            search={scopedSearch(search, guild)}
          >
            My apps
          </Link>
        ))
      )))
    : action;
  /** The server's words, and the club they are about. */
  const refusal = (words: string) =>
    server?.name && /\baccess$/.test(words)
      ? `${words} to ${server.name}`
      : words;
  const of = SIGNS[what];
  return (
    <div
      ref={root}
      role="alert"
      {...(refused && { tabIndex: -1, "data-recovery": "" })}
    >
      <EmptyPage
        sign={!online ? <WifiOff /> : of ? <Sign of={of} /> : <TriangleAlert />}
        action={
          way ||
          (!refused && retry && (
            <Button variant="primary" onClick={retry}>
              Try again
            </Button>
          ))
        }
      >
        {online
          ? refused
            ? refusal(error.message.replace(/\.$/, ""))
            : couldntLoad(what)
          : "No signal"}
      </EmptyPage>
    </div>
  );
}

/** One read under its head or in a side: the rows, the failure, or what it brought. What was read
 * before stays, under one line. */
export function Read<T>({
  query,
  what,
  rows,
  accessAction,
  children,
}: {
  query: UseQueryResult<T, Error>;
  what: string;
  rows?: number;
  /** The way on for a person whom the server refuses. */
  accessAction?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <LoadingRows what={what} rows={rows} />;
  const kept =
    query.data !== undefined && !(query.isError && accessRefused(query.error));
  const failure = query.isError && (
    <FailedRead
      strip={kept}
      what={what}
      error={query.error}
      retry={() => void query.refetch()}
      accessAction={accessAction}
    />
  );
  if (!kept) return failure;
  return (
    <>
      {failure}
      {children(query.data as T)}
    </>
  );
}

/** A page that has nothing for this person: refused, not found or gone. It stands as any other
 * page does, with one way on. */
export function NotHere({
  id,
  title,
  sign,
  action,
  children,
}: {
  id?: string;
  title: string;
  sign: ReactElement;
  action?: ReactNode;
  children: string;
}) {
  return (
    <Place id={id ?? title} title={title} paint="snow" wide low sign={sign}>
      <EmptyPage sign={sign} action={action}>
        {children}
      </EmptyPage>
    </Place>
  );
}
