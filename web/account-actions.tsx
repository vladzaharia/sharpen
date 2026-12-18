import { Flag, UserRoundX } from "lucide-react";
import type { ReactNode } from "react";
import { ListRow } from "../packages/ui/src";
import { REPORT_LABEL } from "../src/copy";
import { DELETE_ACCOUNT, REPORT_ABUSE } from "../src/core/app-head";
import { appHref } from "./client";

export function AccountActions({
  children,
  rows = false,
}: {
  children: ReactNode;
  rows?: boolean;
}) {
  const report = appHref(REPORT_ABUSE);
  const remove = appHref(DELETE_ACCOUNT);
  if (rows)
    return (
      <>
        <ListRow
          name={REPORT_LABEL}
          lead={<Flag size={21} aria-hidden />}
          open={<a href={report} />}
        />
        {children}
        <ListRow
          name="Delete account"
          lead={<UserRoundX size={21} aria-hidden />}
          open={<a href={remove} />}
        />
      </>
    );
  return (
    <>
      <a className="button button--secondary" href={report}>
        {REPORT_LABEL}
      </a>
      {children}
      <a className="button button--quiet" href={remove}>
        Delete account
      </a>
    </>
  );
}
