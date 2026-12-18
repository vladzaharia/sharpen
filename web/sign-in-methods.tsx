import {
  type QueryKey,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";
import type { MethodRow, PublicAccount } from "../src/accounts/directory";
import {
  SIGN_IN_METHODS_HEADING,
  SIGN_OUT_EVERYWHERE,
  SIGN_OUT_EVERYWHERE_BODY,
  signedOutEverywhere,
  signOutEverywhereTitle,
} from "../src/copy";
import { ProfileFormStyles } from "./profile-form";
import staffStyles from "./staff-profile.css?url";
import { Button, ConfirmDialog, toast } from "./ui";
import { useMutationPost } from "./use-write";

/** One row per sign-in method, in the order the server sends them. */
export function MethodList({ methods }: { methods: MethodRow[] }) {
  if (!methods.length) return null;
  return (
    <dl className="staff-records staff-facts">
      {methods.map((method) => (
        <div key={`${method.id}:${method.identity}`}>
          <dt>{method.label}</dt>
          <dd>{method.identity}</dd>
        </div>
      ))}
    </dl>
  );
}

/** How someone signs in, with the one action an administrator has on it. Both the People profile and the platform account screen render this. */
export function SignInMethodsSection({
  name,
  account,
  path,
  guild,
  csrf,
  body,
  invalidate,
}: {
  name: string;
  account: PublicAccount;
  /** The sign-out endpoint. */
  path: string;
  guild: string;
  csrf: string;
  body: object;
  /** Queries to refresh once the person is signed out. */
  invalidate: QueryKey;
}) {
  const [confirming, setConfirming] = useState(false);
  const client = useQueryClient();
  const send = useMutationPost(path, guild, csrf);
  const signOut = useMutation({
    mutationFn: () => send(body, "sign-out"),
    onSuccess: async () => {
      setConfirming(false);
      toast(signedOutEverywhere(name));
      await client.invalidateQueries({ queryKey: invalidate });
    },
  });
  const close = () => {
    setConfirming(false);
    signOut.reset();
  };
  return (
    <section className="staff-section">
      <link rel="stylesheet" href={staffStyles} precedence="staff-profile" />
      <ProfileFormStyles />
      <div className="preference-heading">
        <h2>{SIGN_IN_METHODS_HEADING}</h2>
        <Button
          disabled={!account.signedIn}
          onClick={() => setConfirming(true)}
        >
          {SIGN_OUT_EVERYWHERE}
        </Button>
      </div>
      <MethodList methods={account.methods} />
      {confirming && (
        <ConfirmDialog
          title={signOutEverywhereTitle(name)}
          confirm={SIGN_OUT_EVERYWHERE}
          tone="primary"
          busy={signOut.isPending}
          error={signOut.error}
          onConfirm={() => signOut.mutate()}
          onClose={close}
        >
          <p>{SIGN_OUT_EVERYWHERE_BODY}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
