import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DescriptionList, KeyValue } from "../../packages/ui/src";
import { isReviewGuild } from "../../src/core/review-scope";
import {
  type CreditFeature,
  type CreditPlan,
  type CreditStatement,
  creditRate,
  EXTRA_USAGE,
  features,
  monthlyActivity,
  plans,
} from "../../src/credits/catalog";
import { Crest, clubCrest } from "../brand";
import { get, workspaceKey } from "../client";
import {
  CreditActivity,
  CreditMonth,
  CreditSummary,
  nextCreditPage,
} from "../credit-activity";
import styles from "../credits.css?url";
import { Button, Failure, Pending, SelectField, Sheet } from "../ui";

type Scope = {
  guild: string;
  team: string;
} & (
  | { surface: "gameday" }
  | {
      surface: "player";
      personId: string;
      teams: { id: string; name: string }[];
      select: (id: string) => void;
    }
);

function Prices({ personal }: { personal: boolean }) {
  const rates: CreditFeature[] = personal
    ? ["dropIn", "stickPuck"]
    : [
        "game",
        "goalie",
        "scrimmage",
        "practice",
        "skills",
        "stickPuck",
        "dropIn",
        "quick",
        "basic",
        "deep",
      ];
  return (
    <DescriptionList>
      {rates.map((id) => (
        <KeyValue key={id} label={features[id].name}>
          {creditRate(id)}
        </KeyValue>
      ))}
    </DescriptionList>
  );
}

/** The summary's own shape, unseen, so what follows Extra Usage starts where it will stay. */
function Waiting({ personal }: { personal: boolean }) {
  return (
    <div className="credit-waiting">
      <CreditSummary
        personal={personal}
        balance={{
          plan: Object.keys(plans)[0] as CreditPlan,
          month: new Date().toISOString().slice(0, 7),
          included: 0,
          used: 0,
          reserved: 0,
          grantBalance: 0,
          available: 0,
        }}
      >
        <div className="credit-actions">
          <Button disabled>Activity</Button>
          <Button disabled>Credit rates</Button>
        </div>
      </CreditSummary>
      <Pending />
    </div>
  );
}

function Statement({ scope }: { scope: Scope }) {
  const { guild, team, surface } = scope;
  const [sheet, open] = useState<"history" | "prices" | null>(null);
  const [month, selectMonth] = useState<string>();
  const personal = scope.surface === "player";
  const query = useInfiniteQuery({
    queryKey: [
      ...workspaceKey(guild),
      "credits",
      surface,
      team,
      personal ? scope.personId : null,
      month,
    ],
    initialPageParam: undefined as ReturnType<typeof nextCreditPage>,
    queryFn: ({ signal, pageParam }) =>
      get<CreditStatement>(`/api/${surface}/credits`, {
        guild,
        values: pageParam ?? { team, month },
        signal,
      }),
    getNextPageParam: (last) => nextCreditPage(team, last),
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const current = query.data?.pages[0];
  const status = query.isError ? (
    <Failure error={query.error} retry={() => void query.refetch()} />
  ) : !current ? (
    <Pending />
  ) : null;
  return (
    <>
      {query.isError ? (
        status
      ) : !current ? (
        <Waiting personal={personal} />
      ) : (
        <CreditSummary balance={current.balance} personal={personal}>
          <div className="credit-actions">
            <Button aria-haspopup="dialog" onClick={() => open("history")}>
              Activity
            </Button>
            <Button aria-haspopup="dialog" onClick={() => open("prices")}>
              Credit rates
            </Button>
          </div>
        </CreditSummary>
      )}
      {sheet === "prices" && !query.isError && (
        <Sheet title="Credit rates" onClose={() => open(null)}>
          <Prices personal={personal} />
        </Sheet>
      )}
      {sheet === "history" && (
        <Sheet
          title={personal ? "My activity" : "Team activity"}
          onClose={() => open(null)}
        >
          {status ||
            (current && (
              <>
                <div className="credit-line">
                  <CreditMonth {...current} change={selectMonth} />
                  {current.entries.length > 0 && (
                    <span>{monthlyActivity(current.summary)}</span>
                  )}
                </div>
                <CreditActivity
                  entries={
                    query.data?.pages.flatMap((page) => page.entries) ?? []
                  }
                  next={
                    query.hasNextPage
                      ? () => void query.fetchNextPage()
                      : undefined
                  }
                  loading={query.isFetching}
                />
              </>
            ))}
        </Sheet>
      )}
    </>
  );
}

export function ExtraUsage(scope: Scope) {
  if (!scope.team || isReviewGuild(scope.guild)) return null;
  return (
    <section className="trip-stack extra-usage">
      <link rel="stylesheet" href={styles} precedence="credits" />
      <div className="credit-line">
        <h2>{EXTRA_USAGE}</h2>
        {scope.surface === "player" && scope.teams.length > 1 && (
          <SelectField
            label="Usage team"
            hideLabel
            value={scope.team}
            onValueChange={scope.select}
            options={scope.teams.map((team) => ({
              value: team.id,
              label: team.name,
              content: (
                <span className="settings-team">
                  <Crest team={clubCrest(team)} size={22} decorative />
                  {team.name}
                </span>
              ),
            }))}
          />
        )}
      </div>
      <Statement key={`${scope.guild}:${scope.team}`} scope={scope} />
    </section>
  );
}
