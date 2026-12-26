import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  ConfirmDialog,
  clearToasts,
  DataTable,
  Field,
  Form,
  Pending,
  SelectField,
  Switch,
  toast,
} from "../../../../packages/ui/src";
import {
  CREDITS_NAME,
  type CreditGrant,
  creditWords,
  MAX_GRANT,
} from "../../../../src/credits/catalog";
import type { PlatformCredits } from "../../../../src/credits/report";
import { appHref, get, post } from "../../../client";
import {
  CreditActivity,
  CreditMonth,
  nextCreditPage,
} from "../../../credit-activity";
import creditStyles from "../../../credits.css?url";
import { PrivateRead } from "../../../platform-read";
import { accessRefused } from "../../../query-client";
import { Task } from "../../../shell/side";
import { Sign } from "../../../shell/sign";
import { Styles } from "../../../shell/styles";
import { EmptyPage } from "../states";
import { Facts, Screen, useGo } from "./parts";

type Read = PlatformCredits & { csrf: string };
type Report = NonNullable<Read["report"]>;
type Player = Report["players"][number];
type Recipient = { teamId: string; name: string; userId: string | null };

const money = (digits: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  });
const rounded = money(2);
const exact = money(6);
/** To the cent, or exactly. A cost under a cent is not nothing. */
const amount = (precise: boolean, micros: number) =>
  precise
    ? exact.format(micros / 1_000_000)
    : micros > 0 && micros < 5_000
      ? "Under $0.01"
      : rounded.format(micros / 1_000_000);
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
  const [typed, setTyped] = useState("");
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
      if (accessRefused(error)) {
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
        {recipient.userId && <p>Discord ID {recipient.userId}</p>}
        {write.isPending && <Pending />}
      </ConfirmDialog>
    );
  return (
    <Task
      links
      title="Grant credits"
      fact={recipient.name}
      onClose={close}
      footer={
        <>
          <Button type="submit" form="platform-grant" variant="primary">
            Review grant
          </Button>
        </>
      }
    >
      <Form
        id="platform-grant"
        onSubmit={(event) => {
          event.preventDefault();
          confirm({
            teamId: recipient.teamId,
            userId: recipient.userId,
            amount: Number(typed),
            requestId,
          });
        }}
      >
        <Field label="Credits">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_GRANT}
            step={1}
            required
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setRequestId(crypto.randomUUID());
            }}
          />
        </Field>
      </Form>
    </Task>
  );
}

/** What the month cost, to the cent unless the exact amounts are asked for. */
function Costs({
  costs,
  summary,
  balance,
  precise,
  setPrecise,
}: Pick<Report, "costs" | "summary" | "balance"> & {
  precise: boolean;
  setPrecise: (precise: boolean) => void;
}) {
  const usd = (micros: number) => amount(precise, micros);
  const rows: [string, string][] = [
    [costs.priced ? "Total" : "Recorded total", usd(costs.total)],
    ["OpenAI", usd(costs.openai)],
  ];
  if (costs.anthropic) rows.push(["Anthropic", usd(costs.anthropic)]);
  if (costs.priced || costs.recording)
    rows.push(["Recordings", usd(costs.recording)]);
  if (costs.priced || costs.processing)
    rows.push(["Processing", usd(costs.processing)]);
  if (costs.priced || costs.attempts)
    rows.push(["Attempts", usd(costs.attempts)]);
  rows.push(["Upload estimate", usd(costs.staging)]);
  if (costs.priced || costs.fixed) rows.push(["Fixed fees", usd(costs.fixed)]);
  rows.push(["On hold", usd(costs.held)]);
  if (balance.plan === "regular" && costs.analysisUnavailable)
    rows.push(["Video analysis", "Unavailable"]);
  return (
    <>
      <Facts
        items={[
          ["Used", creditWords(summary.used)],
          ["Held", creditWords(summary.reserved)],
          ["Granted", creditWords(summary.granted)],
        ]}
      />
      <table className="platform-costs">
        <caption>Costs in USD</caption>
        <tbody>
          {rows.map(([name, value]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Switch
        label="Exact amounts"
        checked={precise}
        onCheckedChange={setPrecise}
      />
    </>
  );
}

export function CreditsPage({ guild }: { guild: string }) {
  const [team, setTeam] = useState<string>();
  const [month, setMonth] = useState<string>();
  const [recipient, select] = useState<Recipient>();
  // One choice for the costs and for each entry of the activity.
  const [precise, setPrecise] = useState(false);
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
  const go = useGo();
  // Only what was already read: the credits do not name their server.
  const server = useQueryClient().getQueryData<{
    server?: { name: string | null };
  }>(["platform", "server", guild])?.server?.name;
  const back = () => go(`/platform/servers/${guild}`);
  const toServer = (
    <a
      className="button button--primary"
      href={appHref(`/platform/servers/${guild}`)}
      onClick={(event) => {
        event.preventDefault();
        back();
      }}
    >
      Back to the server
    </a>
  );
  return (
    <Screen
      title={CREDITS_NAME}
      sign={<Sign of="credits" />}
      fact={server ?? undefined}
      back={{ label: "Back to the server", go: back }}
    >
      <Styles href={creditStyles} />
      <PrivateRead query={query} what="credits">
        {({ pages }) => {
          const first = pages[0];
          const report = first?.report;
          if (!first || !report)
            return (
              <EmptyPage sign={<Sign of="credits" />} action={toServer}>
                {server ? `${server} has no teams` : "No teams yet"}
              </EmptyPage>
            );
          const club = first.teams.find((t) => t.id === report.teamId);
          if (!club)
            return (
              <EmptyPage
                sign={<Sign of="credits" />}
                action={
                  <Button
                    variant="primary"
                    onClick={() => {
                      setTeam(undefined);
                      setMonth(undefined);
                    }}
                  >
                    Other teams
                  </Button>
                }
              >
                Team not found
              </EmptyPage>
            );
          const nameOf = (id: string | null) => {
            if (!id) return club.name;
            const player = report.players.find((p) => p.userId === id);
            return player ? playerName(player) : "Former player";
          };
          const { balance } = report;
          const grant = (userId: string | null, name: string) =>
            choose({ teamId: club.id, userId, name });
          // The side's own action leads while it is open.
          const granting = recipient?.teamId === club.id && !club.archived;
          return (
            <>
              <div className="platform-bar">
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
                {!!club.archived && <Badge>Archived</Badge>}
              </div>
              <div className="platform-split">
                <div className="platform-column">
                  <section
                    className="platform-section platform-balance"
                    aria-labelledby="team-credits"
                  >
                    <div className="platform-head">
                      <h2 id="team-credits">Team credits</h2>
                      {!club.archived && (
                        <Button
                          variant={granting ? "secondary" : "primary"}
                          aria-haspopup="dialog"
                          aria-label="Grant team credits"
                          onClick={() => grant(null, club.name)}
                        >
                          Grant
                        </Button>
                      )}
                    </div>
                    <p className="platform-total">
                      <strong>
                        {balance.available.toLocaleString("en-US")}
                      </strong>{" "}
                      left
                    </p>
                    {balance.included > 0 && (
                      <meter
                        aria-label="Used this month"
                        max={balance.included}
                        value={balance.used}
                      />
                    )}
                    <Facts
                      row
                      items={[
                        ["This month", balance.included],
                        ["Extra", balance.grantBalance],
                        ["Held", balance.reserved],
                        ["Used", balance.used],
                      ]}
                    />
                  </section>
                  {!!report.players.length && (
                    <section
                      className="platform-section"
                      aria-labelledby="player-credits"
                    >
                      <h2 id="player-credits">Player credits</h2>
                      <DataTable
                        label="Player credits"
                        size={10000}
                        columns={[
                          { key: "player", label: "Player" },
                          { key: "left", label: "Left", num: true },
                          { key: "extra", label: "Extra", num: true },
                          {
                            key: "held",
                            label: "Held",
                            num: true,
                            extra: true,
                          },
                          {
                            key: "used",
                            label: "Used",
                            num: true,
                            extra: true,
                          },
                          { key: "grant", label: "" },
                        ]}
                        rows={report.players.map((player) => ({
                          id: player.userId,
                          cells: [
                            playerName(player),
                            player.balance.available,
                            player.balance.grantBalance,
                            player.balance.reserved,
                            player.balance.used,
                            club.archived ? (
                              ""
                            ) : (
                              <Button
                                key="grant"
                                aria-label={`Grant credits to ${playerName(player)}`}
                                aria-haspopup="dialog"
                                onClick={() =>
                                  grant(player.userId, playerName(player))
                                }
                              >
                                Grant
                              </Button>
                            ),
                          ],
                        }))}
                      />
                    </section>
                  )}
                </div>
                <div className="platform-column">
                  <section className="platform-section" aria-labelledby="usage">
                    <div className="platform-head">
                      <h2 id="usage">Team and players</h2>
                      <CreditMonth
                        {...report}
                        change={(value) => {
                          setTeam(club.id);
                          setMonth(value);
                        }}
                      />
                    </div>
                    <Costs
                      {...report}
                      precise={precise}
                      setPrecise={setPrecise}
                    />
                  </section>
                  <section
                    className="platform-section"
                    aria-labelledby="activity"
                  >
                    <h2 id="activity">Activity</h2>
                    <CreditActivity
                      entries={pages.flatMap(
                        (page) => page.report?.entries ?? [],
                      )}
                      loading={query.isFetching}
                      next={
                        query.hasNextPage
                          ? () => void query.fetchNextPage()
                          : undefined
                      }
                      details={(entry) =>
                        [
                          nameOf(entry.userId),
                          entry.operatorId && "By an operator",
                          entry.cost !== null && amount(precise, entry.cost),
                          entry.held !== null &&
                            `${amount(precise, entry.held)} on hold`,
                        ]
                          .filter(Boolean)
                          .join(", ")
                      }
                    />
                  </section>
                </div>
              </div>
              {recipient?.teamId === club.id && !club.archived && (
                <Grant
                  // What was typed, and its request id, belong to one recipient.
                  key={`${first.csrf}/${recipient.teamId}/${recipient.userId}`}
                  guild={guild}
                  csrf={first.csrf}
                  recipient={recipient}
                  close={() => select(undefined)}
                />
              )}
            </>
          );
        }}
      </PrivateRead>
    </Screen>
  );
}
