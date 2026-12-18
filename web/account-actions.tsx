import type { ReactNode } from "react";
import { REPORT_LABEL } from "../src/copy";
import { DELETE_ACCOUNT, REPORT_ABUSE } from "../src/core/app-head";
import { appHref } from "./client";

export function AccountActions({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="button button--secondary" href={appHref(REPORT_ABUSE)}>
        {REPORT_LABEL}
      </a>
      {children}
      <a className="button button--quiet" href={appHref(DELETE_ACCOUNT)}>
        Delete account
      </a>
    </>
  );
}
