import { useQuery } from "@tanstack/react-query";
import type { PublicAccount } from "../src/accounts/directory";
import { get } from "./client";
import { SignInMethodsSection } from "./sign-in-methods";
import { Failure } from "./ui";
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
    return <Failure error={read.error} retry={() => void read.refetch()} />;
  const data = read.data;
  if (read.isPending || !data?.account) return null;
  return (
    <SignInMethodsSection
      name={name}
      account={data.account}
      path="/api/people/account/sign-out"
      guild={guild}
      csrf={data.csrf}
      body={{ id: discordId }}
      invalidate={["person-account", guild, discordId]}
    />
  );
}
