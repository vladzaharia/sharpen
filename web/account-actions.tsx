import { Flag, UserRoundX } from "lucide-react";
import type { ReactNode } from "react";
import { ListRow } from "../packages/ui/src";
import { REPORT_LABEL } from "../src/copy";
import { DELETE_ACCOUNT, REPORT_ABUSE } from "../src/core/app-head";
import { appHref } from "./client";

export function AccountActions({ children }: { children: ReactNode }) {
  return (
    <>
      <ListRow
        name={REPORT_LABEL}
        lead={<Flag size={21} aria-hidden />}
        open={<a href={appHref(REPORT_ABUSE)} />}
      />
      {children}
      <ListRow
        name="Delete account"
        lead={<UserRoundX size={21} aria-hidden />}
        open={<a href={appHref(DELETE_ACCOUNT)} />}
      />
    </>
  );
}
