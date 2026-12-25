import { useQuery } from "@tanstack/react-query";
import { LogOut, Trash2 } from "lucide-react";
import { Failure, ListRow, RowList } from "../../../packages/ui/src";
import { SIGN_IN_METHODS_HEADING } from "../../../src/copy";
import { DELETE_ACCOUNT, REPORT_ABUSE } from "../../../src/core/app-head";
import { appHref } from "../../client";
import { needsSignal } from "../../shell/account/phone";
import type { SideProps } from "../../shell/area";
import { Task } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import staffCss from "../../staff-profile.css?url";
import { useSignOut } from "../../workspace";
import { forgetForDeletion } from "../device/privacy";
import {
  accountMethods,
  HeldMethods,
  METHODS_LOST,
  MySignInMethods,
} from "./sign-in";
import signInCss from "./sign-in.css?url";

/** The account beside Home. It is the same whichever server Home has chosen. */
export function AccountSide({ onClose }: SideProps) {
  const read = useQuery(accountMethods);
  const { pending, signOut } = useSignOut();
  const lost = read.isPending && read.isPaused;
  return (
    <Task title="Account" paint="steel" onClose={onClose}>
      <Styles href={staffCss} />
      <Styles href={signInCss} />
      {read.isPending && !lost ? (
        <HeldMethods />
      ) : (
        <>
          {lost ? (
            <section className="staff-section">
              <h2>{SIGN_IN_METHODS_HEADING}</h2>
              <Failure error={METHODS_LOST} retry={() => void read.refetch()} />
            </section>
          ) : (
            <MySignInMethods />
          )}
        </>
      )}
      <RowList
        className="my-account"
        label="Account"
        cells={{ lead: true, last: true }}
      >
        <ListRow
          name="Report"
          lead={<Sign of="complaints" />}
          // biome-ignore lint/a11y/useAnchorContent: the row names the link.
          open={<a href={appHref(REPORT_ABUSE)} />}
        />
        <ListRow
          name="Sign out"
          lead={<LogOut size={21} aria-hidden />}
          menu={false}
          open={
            <button
              type="button"
              disabled={pending}
              onClick={() => signOut()}
            />
          }
        />
        <ListRow
          name="Delete account"
          lead={<Trash2 size={21} aria-hidden />}
          open={
            // biome-ignore lint/a11y/useAnchorContent: the row names the link.
            <a
              href={appHref(DELETE_ACCOUNT)}
              onClick={(event) => {
                needsSignal("Deleting your account needs a signal")(event);
                if (!event.defaultPrevented) forgetForDeletion();
              }}
            />
          }
        />
      </RowList>
    </Task>
  );
}
