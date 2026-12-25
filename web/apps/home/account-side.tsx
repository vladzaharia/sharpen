import { useQuery } from "@tanstack/react-query";
import { LogOut, UserRoundX } from "lucide-react";
import { Failure, ListRow, RowList } from "../../../packages/ui/src";
import { SIGN_IN_METHODS_HEADING } from "../../../src/copy";
import { DELETE_ACCOUNT } from "../../../src/core/app-head";
import { appHref } from "../../client";
import { needsSignal } from "../../shell/account/phone";
import type { SideProps } from "../../shell/area";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import staffCss from "../../staff-profile.css?url";
import { useSignOut } from "../../workspace";
import { forgetForDeletion } from "../device/privacy";
import { accountMethods, MySignInMethods } from "./sign-in";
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
      {/* The methods stand above the rows, so neither is drawn before they are read. */}
      {read.isPending && !lost ? (
        <span className="sr-only" role="status">
          Loading
        </span>
      ) : (
        <>
          {lost ? (
            <section className="staff-section">
              <h2>{SIGN_IN_METHODS_HEADING}</h2>
              <Failure
                error="Account unavailable offline."
                retry={() => void read.refetch()}
              />
            </section>
          ) : (
            <MySignInMethods />
          )}
          <RowList
            className="my-account"
            label="Account"
            cells={{ lead: true, last: true }}
          >
            <ListRow
              name="Sign out"
              lead={<LogOut size={21} aria-hidden />}
              menu={false}
              open={
                <button type="button" disabled={pending} onClick={signOut} />
              }
            />
            <ListRow
              name="Delete account"
              lead={<UserRoundX size={21} aria-hidden />}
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
        </>
      )}
    </Task>
  );
}
