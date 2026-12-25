import type { UseQueryResult } from "@tanstack/react-query";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Empty } from "../../../packages/ui/src";
import { couldntLoad } from "../../../src/copy";
import { QueryFailure } from "../../dashboard";
import { accessRefused } from "../../query-client";
import { Place } from "../../shell/place";
import { Styles } from "../../shell/styles";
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
  /** The fact, without a full stop. */
  children: string;
}) {
  return (
    <div className="office-states__empty">
      <Styles href={css} />
      <span className="office-states__sign" aria-hidden="true">
        {sign}
      </span>
      <Empty poster action={action}>
        {children}
      </Empty>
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

/** A read that brought nothing: one line with "Try again". A refusal keeps the server's own words. `action` is the way on; a session that ended
 * offers Sign in instead of it, unless `accessAction` says otherwise. */
export function FailedRead({
  what,
  error,
  ...props
}: Omit<ComponentProps<typeof QueryFailure>, "error"> & {
  /** What did not come, within a sentence, such as "games". */
  what: string;
  error?: Error | null;
}) {
  return (
    <QueryFailure
      {...props}
      error={
        error && accessRefused(error) ? error : new Error(couldntLoad(what))
      }
    />
  );
}

/** One read under its head or in a side: the rows, the line, or what it brought. What was read
 * before stays under the line. */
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
  const failure = query.isError && (
    <FailedRead
      what={what}
      error={query.error}
      retry={() => void query.refetch()}
      accessAction={accessAction}
    />
  );
  if (query.data === undefined || (query.isError && accessRefused(query.error)))
    return failure;
  return (
    <>
      {failure}
      {children(query.data)}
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
