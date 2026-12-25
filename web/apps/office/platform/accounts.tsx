import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  Avatar,
  Button,
  DataTable,
  Empty,
  SearchField,
} from "../../../../packages/ui/src";
import type {
  AccountSummary,
  PublicAccount,
} from "../../../../src/accounts/directory";
import {
  ACCOUNTS_HEADING,
  FIND_ACCOUNT,
  NO_MATCHING_ACCOUNTS,
} from "../../../../src/copy";
import { ApiError, appHref, get } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { Task } from "../../../shell/side";
import { Sign } from "../../../shell/sign";
import { SignInMethodsSection } from "../../../sign-in-methods";
import { EmptyPage } from "../states";
import { CopyRow, Screen, useGo } from "./parts";

export const avatarSrc = (id: string, hash?: string) =>
  hash ? `/avatars/${id}/${hash}.png` : undefined;

type Accounts = { csrf: string; accounts: AccountSummary[] };
type AccountRead = { csrf: string; account: PublicAccount };

export function AccountPage({ open }: { open?: string }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const term = text.trim().slice(0, 100);
  useEffect(() => {
    const timer = setTimeout(() => setQ(term), 250);
    return () => clearTimeout(timer);
  }, [term]);
  const query = useQuery({
    refetchOnWindowFocus: "always",
    queryKey: ["platform", "accounts", "list", q],
    queryFn: ({ signal }) =>
      get<Accounts>(
        q
          ? `/api/platform/accounts?q=${encodeURIComponent(q)}`
          : "/api/platform/accounts",
        { signal },
      ),
    placeholderData: keepPreviousData,
  });
  return (
    <Screen title={ACCOUNTS_HEADING} sign={<Sign of="members" />}>
      <search className="platform-bar">
        <SearchField
          label={`${FIND_ACCOUNT} by name or Discord ID`}
          hideLabel
          placeholder={FIND_ACCOUNT}
          value={text}
          maxLength={100}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setText(event.currentTarget.value)}
        />
      </search>
      <PrivateRead query={query} what="accounts">
        {({ accounts }) => (
          <AccountTable
            accounts={accounts}
            open={open}
            searching={q !== ""}
            clear={() => {
              setText("");
              setQ("");
            }}
          />
        )}
      </PrivateRead>
      {open && <Account key={open} id={open} />}
    </Screen>
  );
}

export function AccountTable({
  accounts,
  open,
  searching,
  clear,
}: {
  accounts: AccountSummary[];
  open?: string;
  searching: boolean;
  clear: () => void;
}) {
  const go = useGo();
  if (!accounts.length)
    return searching ? (
      <Empty action={<Button onClick={clear}>Clear search</Button>}>
        {NO_MATCHING_ACCOUNTS}
      </Empty>
    ) : (
      <EmptyPage sign={<Sign of="members" />}>No accounts yet</EmptyPage>
    );
  return (
    <div className="platform-accounts">
      <DataTable
        label={ACCOUNTS_HEADING}
        size={10000}
        columns={[
          { key: "name", label: "Name" },
          { key: "id", label: "Discord ID", extra: true },
        ]}
        rows={accounts.map((account) => ({
          id: account.discordId,
          name: account.name,
          current: account.discordId === open,
          cells: [
            <span key="name" className="platform-named">
              <Avatar
                name={account.name}
                size={28}
                src={avatarSrc(account.discordId, account.avatar)}
              />
              <b>{account.name}</b>
            </span>,
            <span key="id" className="platform-id">
              {account.discordId}
            </span>,
          ],
        }))}
        onOpen={(id) => go(`/platform/accounts/${id}`)}
      />
    </div>
  );
}

export function AccountView({ csrf, account }: AccountRead) {
  return (
    <div className="office-platform platform-pane">
      <div className="platform-named platform-named--large">
        <Avatar
          name={account.name}
          size={56}
          src={avatarSrc(account.discordId, account.avatar)}
        />
        <CopyRow label="Discord ID" value={account.discordId} />
      </div>
      <SignInMethodsSection
        name={account.name}
        account={account}
        path={`/api/platform/accounts/${account.discordId}/sign-out`}
        removePath={`/api/platform/accounts/${account.discordId}/remove`}
        guild=""
        csrf={csrf}
        body={{}}
        invalidate={["platform", "accounts"]}
      />
    </div>
  );
}

export function NoAccount({ close }: { close: () => void }) {
  return (
    <Empty
      action={
        <a
          className="button button--primary"
          href={appHref("/platform/accounts")}
          onClick={(event) => {
            event.preventDefault();
            close();
          }}
        >
          {ACCOUNTS_HEADING}
        </a>
      }
    >
      No account with this Discord ID
    </Empty>
  );
}

function Account({ id }: { id: string }) {
  const go = useGo();
  const query = useQuery({
    refetchOnWindowFocus: "always",
    queryKey: ["platform", "accounts", "detail", id],
    queryFn: ({ signal }) =>
      get<AccountRead>(`/api/platform/accounts/${id}`, { signal }),
  });
  const close = () => go("/platform/accounts", true);
  const account = query.data?.account;
  const missing = query.error instanceof ApiError && query.error.status === 404;
  // The list knows the name already. Without it the place for it waits, so that
  // no other title is read first.
  const listed = useQueryClient()
    .getQueriesData<Accounts>({ queryKey: ["platform", "accounts", "list"] })
    .flatMap(([, read]) => read?.accounts ?? [])
    .find((known) => known.discordId === id);
  const name = account?.name ?? listed?.name;
  return (
    <Task
      links
      title={(!missing && name) || (query.isError ? "Account" : "")}
      fact={!missing && account && !account.signedIn ? "Signed out" : undefined}
      onClose={close}
    >
      {missing ? (
        <NoAccount close={close} />
      ) : (
        <PrivateRead query={query} what="the account">
          {(read) => <AccountView key={read.csrf} {...read} />}
        </PrivateRead>
      )}
    </Task>
  );
}
