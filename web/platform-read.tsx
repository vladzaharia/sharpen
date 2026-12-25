import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { FailedRead, LoadingRows } from "./apps/office/states";
import { ApiError, appHref } from "./client";
import { ExternalLink } from "./workspace";

/** Platform pages are private even to the sign-in router. Keep the tab and
 * recheck it when the operator returns from signing in. */
function accessAction(error: Error | null) {
  if (!(error instanceof ApiError)) return;
  if (error.status === 401)
    return (
      <ExternalLink
        className="button button--primary"
        href={appHref("/signin")}
      >
        Sign in
      </ExternalLink>
    );
  if (error.status === 404)
    return (
      <a className="button button--primary" href={appHref("/platform")}>
        Servers
      </a>
    );
}

/** Directory data and typed searches are retired on any failed read. */
export function PrivateRead<T>({
  query,
  what,
  children,
}: {
  /** What is read, within a sentence, such as "servers". */
  what: string;
  query: UseQueryResult<T, Error>;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <LoadingRows what={what} />;
  if (query.isError)
    return (
      <FailedRead
        what={what}
        error={query.error}
        retry={() => void query.refetch()}
        accessAction={accessAction(query.error)}
      />
    );
  return children(query.data);
}
