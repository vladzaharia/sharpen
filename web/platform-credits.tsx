import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DescriptionList, KeyValue } from "../packages/ui/src";
import {
  type CreditGrant,
  creditWords,
  EXTRA_USAGE,
  MAX_GRANT,
} from "../src/credits/catalog";
import type { PlatformCredits } from "../src/credits/report";
import { appHref, get, post } from "./client";
import {
  CreditActivity,
  CreditMonth,
  CreditSummary,
  creditBalanceLine,
  nextCreditPage,
} from "./credit-activity";
import styles from "./credits.css?url";
import { ListRow, RowList } from "./list";
import { PrivateRead } from "./platform-read";
import { accessLost } from "./query-client";
import {
  Button,
  ConfirmDialog,
  clearToasts,
  Empty,
  Field,
  Form,
  Modal,
  PageHeading,
  Pending,
  SelectField,
  toast,
} from "./ui";

type Read = PlatformCredits & { csrf: string };
type Report = NonNullable<Read["report"]>;
type Player = Report["players"][number];
type Recipient = { teamId: string; name: string; userId: string | null };

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
const usd = (micros: number) => dollars.format(micros / 1_000_000);
const playerName = (player: Player) =>
  player.number ? `${player.name} #${player.number}` : player.name;
const endpoint = (guild: string) => `/api/platform/servers/${guild}/credits`;

// Keep the confirmation and its original request id on a failed delivery.
// Retrying a lost response can never grant the same credits twice.
function Grant({
  guild,
  csrf,
  recipient,
  close,
}: {
  guild: string;
  csrf: string;
  recipient: Recipient;
  close: () => void;
}) {
  const client = useQueryClient();
  const [amount, setAmount] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [request, confirm] = useState<CreditGrant>();
  const sending = useRef(false);
  const write = useMutation({
    gcTime: 0,
    mutationFn: (grant: CreditGrant) =>
      post<{ status: "granted" | "duplicate" }>(
        endpoint(guild),
        "",
        csrf,
        grant,
      ),
    onSuccess: ({ status }, grant) => {
      close();
      toast(
        status === "duplicate"
          ? "Credits already granted."
          : `Granted ${creditWords(grant.amount)} to ${recipient.name}.`,
        "neutral",
        `platform:${guild}`,
      );
      void client.invalidateQueries({
        queryKey: ["platform", "server", guild, "credits"],
      });
      void client.invalidateQueries({ queryKey: ["platform", "audit"] });
    },
    onError: async (error) => {
      if (accessLost(error)) {
        close();
        await client.resetQueries({ queryKey: ["platform", "server", guild] });
      }
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  if (request)
    return (
      <ConfirmDialog
        title={`Grant ${creditWords(request.amount)} to ${recipient.name}?`}
        confirm="Grant credits"
        cancel="Back"
        busy={write.isPending}
        error={write.error}
        onClose={() => {
          write.reset();
          confirm(undefined);
        }}
        onConfirm={() => {
          if (sending.current) return;
          sending.current = true;
          write.mutate(request);
        }}
      >
        {recipient.userId && <p>{recipient.userId}</p>}
        {write.isPending && <Pending />}
      </ConfirmDialog>
    );
  return (
    <Modal title="Grant credits" onClose={close}>
      <Form
        className="credit-grant"
        onSubmit={(event) => {
          event.preventDefault();
          confirm({
            teamId: recipient.teamId,
            userId: recipient.userId,
            amount: Number(amount),
            requestId,
          });
        }}
      >
        <strong>{recipient.name}</strong>
        <Field label="Credits">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_GRANT}
            step={1}
            required
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setRequestId(crypto.randomUUID());
            }}
          />
        </Field>
        <Button type="submit" variant="primary">
          Review grant
        </Button>
      </Form>
    </Modal>
  );
}

function Costs({
  costs,
  summary,
  balance,
}: Pick<Report, "costs" | "summary" | "balance">) {
  return (
    <div className="credit-costs">
      <section>
        <h3>All accounts</h3>
        <DescriptionList>
          <KeyValue label="Used">{creditWords(summary.used)}</KeyValue>
          <KeyValue label="Reserved">{creditWords(summary.reserved)}</KeyValue>
          <KeyValue label="Granted">{creditWords(summary.granted)}</KeyValue>
        </DescriptionList>
      </section>
      <section>
        <h3>Costs in USD</h3>
        <DescriptionList>
          <KeyValue label="Total">{usd(costs.total)}</KeyValue>
          <KeyValue label="OpenAI">{usd(costs.openai)}</KeyValue>
          {!!costs.anthropic && (
            <KeyValue label="Anthropic">{usd(costs.anthropic)}</KeyValue>
          )}
          <KeyValue label="Recordings">{usd(costs.recording)}</KeyValue>
          <KeyValue label="Processing">{usd(costs.processing)}</KeyValue>
          <KeyValue label="Attempts">{usd(costs.attempts)}</KeyValue>
          <KeyValue label="Uploads">{usd(costs.staging)}</KeyValue>
          <KeyValue label="Fixed fees">{usd(costs.fixed)}</KeyValue>
          <KeyValue label="On hold">{usd(costs.held)}</KeyValue>
          {balance.plan === "regular" && costs.fundingIssue && (
            <KeyValue label="Film funding">
              {costs.fundingIssue === "changed"
                ? "Allocation changed"
                : "Unavailable"}
            </KeyValue>
          )}
          {costs.funding && (
            <>
              <KeyValue label="Monthly limit">
                {usd(costs.funding.limit)}
              </KeyValue>
              <KeyValue label="Reserve">{usd(costs.funding.reserve)}</KeyValue>
              <KeyValue label="Uncommitted">
                {usd(costs.funding.uncommitted)}
              </KeyValue>
            </>
          )}
        </DescriptionList>
      </section>
    </div>
  );
}

export default function PlatformUsage({ guild }: { guild: string }) {
  const [team, setTeam] = useState<string>();
  const [month, setMonth] = useState<string>();
  const [recipient, select] = useState<Recipient>();
  const scope = `platform:${guild}`;
  const choose = (selection: Recipient) => {
    clearToasts(scope);
    select(selection);
  };
  const query = useInfiniteQuery({
    queryKey: ["platform", "server", guild, "credits", team, month],
    queryFn: ({ signal, pageParam }) =>
      get<Read>(endpoint(guild), {
        signal,
        values: pageParam ?? { team, month },
      }),
    initialPageParam: undefined as ReturnType<typeof nextCreditPage>,
    getNextPageParam: ({ report }) =>
      report ? nextCreditPage(report.teamId, report) : undefined,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  useEffect(() => {
    if (query.isError) {
      select(undefined);
      clearToasts(scope);
    }
    return () => clearToasts(scope);
  }, [scope, query.isError]);
  return (
    <>
      <link rel="stylesheet" href={styles} precedence="credits" />
      <div className="platform-server">
        <a
          className="button button--quiet platform-back"
          href={appHref(`/platform/servers/${guild}`)}
        >
          <ChevronLeft size={18} aria-hidden /> Server
        </a>
        <PageHeading title={EXTRA_USAGE} />
      </div>
      <PrivateRead query={query}>
        {({ pages }) => {
          const first = pages[0];
          const report = first?.report;
          if (!first || !report) return <Empty>No teams.</Empty>;
          const club = first.teams.find((t) => t.id === report.teamId);
          if (!club) return <Empty>Team unavailable.</Empty>;
          const nameOf = (id: string | null) => {
            if (!id) return club.name;
            const player = report.players.find((p) => p.userId === id);
            return player ? playerName(player) : id;
          };
          return (
            <div className="platform-reports credit-report">
              <section>
                <div className="credit-line">
                  <SelectField
                    label="Team"
                    hideLabel
                    value={club.id}
                    onValueChange={(value) => {
                      setTeam(value);
                      setMonth(undefined);
                      select(undefined);
                    }}
                    options={first.teams.map((t) => ({
                      value: t.id,
                      label: t.archived ? `${t.name} · Archived` : t.name,
                    }))}
                  />
                  {!club.archived && (
                    <Button
                      variant="primary"
                      aria-haspopup="dialog"
                      onClick={() =>
                        choose({
                          teamId: club.id,
                          userId: null,
                          name: club.name,
                        })
                      }
                    >
                      Grant team credits
                    </Button>
                  )}
                </div>
                <CreditSummary balance={report.balance} personal={false} />
              </section>
              <section className="credit-history">
                <div className="credit-line">
                  <h2>Activity</h2>
                  <CreditMonth
                    {...report}
                    change={(value) => {
                      setTeam(club.id);
                      setMonth(value);
                    }}
                  />
                </div>
                <Costs {...report} />
                <CreditActivity
                  entries={pages.flatMap((page) => page.report?.entries ?? [])}
                  loading={query.isFetching}
                  next={
                    query.hasNextPage
                      ? () => void query.fetchNextPage()
                      : undefined
                  }
                  details={(entry) =>
                    [
                      nameOf(entry.userId),
                      entry.operatorId && `By ${entry.operatorId}`,
                      entry.cost !== null && usd(entry.cost),
                      entry.held !== null && `${usd(entry.held)} on hold`,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  }
                />
              </section>
              {!!report.players.length && (
                <section>
                  <h2>Player credits</h2>
                  <RowList label="Player credits" cells={{ action: true }}>
                    {report.players.map((player) => (
                      <ListRow
                        key={player.userId}
                        name={playerName(player)}
                        meta={creditBalanceLine(player.balance)}
                        action={
                          <Button
                            aria-label={`Grant credits to ${playerName(player)}`}
                            aria-haspopup="dialog"
                            onClick={() =>
                              choose({
                                teamId: club.id,
                                userId: player.userId,
                                name: playerName(player),
                              })
                            }
                          >
                            Grant credits
                          </Button>
                        }
                      />
                    ))}
                  </RowList>
                </section>
              )}
              {recipient?.teamId === club.id && !club.archived && (
                <Grant
                  key={first.csrf}
                  guild={guild}
                  csrf={first.csrf}
                  recipient={recipient}
                  close={() => select(undefined)}
                />
              )}
            </div>
          );
        }}
      </PrivateRead>
    </>
  );
}
