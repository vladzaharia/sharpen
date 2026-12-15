import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { PublicAccount } from "../src/accounts/directory";
import {
  SIGN_IN_METHODS_HEADING,
  SIGN_OUT_EVERYWHERE,
  SIGN_OUT_EVERYWHERE_BODY,
  signedOutEverywhere,
  signOutEverywhereTitle,
} from "../src/copy";
import { get } from "./client";
import { QueryFailure } from "./dashboard";
import { MethodList } from "./sign-in-methods";
import { Button, ConfirmDialog, toast } from "./ui";
import { useMutationPost } from "./use-write";
import { useWorkspace } from "./workspace";

type PersonAccountRead = { csrf: string; account: PublicAccount | null };

const readAccount = (guild: string, id: string, signal?: AbortSignal) =>
  get<PersonAccountRead>("/api/people/account", {
    guild,
    values: { id },
    signal,
  });

/** An administrator's view of how a person signs in, with the one thing they can do about it. */
export function PersonSignIn({
  discordId,
  name,
}: {
  discordId: string;
  name: string;
}) {
  const { guild } = useWorkspace();
  const read = useQuery({
    queryKey: ["person-account", guild, discordId],
    queryFn: ({ signal }) => readAccount(guild, discordId, signal),
  });
  if (read.isError)
    return (
      <QueryFailure error={read.error} retry={() => void read.refetch()} />
    );
  const data = read.data;
  if (read.isPending || !data?.account) return null;
  return (
    <SignInSection
      guild={guild}
      discordId={discordId}
      name={name}
      csrf={data.csrf}
      account={data.account}
    />
  );
}

function SignInSection({
  guild,
  discordId,
  name,
  csrf,
  account,
}: {
  guild: string;
  discordId: string;
  name: string;
  csrf: string;
  account: PublicAccount;
}) {
  const [confirming, setConfirming] = useState(false);
  const client = useQueryClient();
  const send = useMutationPost("/api/people/account/sign-out", guild, csrf);
  const signOut = useMutation({
    mutationFn: () => send({ id: discordId }, "sign-out"),
    onSuccess: async () => {
      setConfirming(false);
      toast(signedOutEverywhere(name));
      await client.invalidateQueries({
        queryKey: ["person-account", guild, discordId],
      });
    },
  });
  const close = () => {
    setConfirming(false);
    signOut.reset();
  };
  return (
    <section className="staff-section">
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
