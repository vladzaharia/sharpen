import type { ReactNode } from "react";
import { YOUR_CREDITS } from "../src/copy";
import {
  type CreditBalance,
  type CreditEntry,
  type CreditStatement,
  creditMonthName,
  creditWords,
  entryAmount,
  entryName,
  plans,
} from "../src/credits/catalog";
import { ListRow, RowList } from "./list";
import { Button, Empty, SelectField, when } from "./ui";

// Keep paging the month and team actually shown, even if the Pacific
// month or the first team in the operator directory changes mid-read.
export function nextCreditPage(
  team: string,
  { month, more, entries }: Pick<CreditStatement, "month" | "more" | "entries">,
) {
  const before = entries.at(-1)?.id;
  return more && before ? { team, month, before } : undefined;
}

export function CreditSummary({
  balance,
  personal,
  children,
}: {
  balance: CreditBalance;
  personal: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="credit-summary">
      <div className="credit-line">
        <strong>{personal ? YOUR_CREDITS : "Team credits"}</strong>
        <span>
          {plans[balance.plan].name} · {creditMonthName(balance.month)}
        </span>
      </div>
      <dl className="credit-counts">
        <div>
          <dt>Available</dt>
          <dd>{balance.available.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Monthly</dt>
          <dd>{balance.included}</dd>
        </div>
        <div>
          <dt>Used</dt>
          <dd>{balance.used.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Reserved</dt>
          <dd>{balance.reserved.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>From grants</dt>
          <dd>{balance.grantBalance.toLocaleString("en-US")}</dd>
        </div>
      </dl>
      {children}
    </div>
  );
}

export function CreditMonth({
  month,
  months,
  change,
}: {
  month: string;
  months: string[];
  change: (month: string) => void;
}) {
  if (months.length === 1) return <strong>{creditMonthName(month)}</strong>;
  return (
    <SelectField
      label="Usage month"
      hideLabel
      value={month}
      onValueChange={change}
      options={months.map((value) => ({
        value,
        label: creditMonthName(value),
      }))}
    />
  );
}

export function CreditActivity<T extends CreditEntry>({
  entries,
  next,
  loading,
  details,
}: {
  entries: T[];
  next?: () => void;
  loading: boolean;
  details?: (entry: T) => string;
}) {
  if (!entries.length) return <Empty>No credit activity.</Empty>;
  return (
    <>
      <RowList label="Credit activity" cells={{ badge: true }}>
        {entries.map((entry) => (
          <ListRow
            key={entry.id}
            item={entry.id}
            name={entryName(entry)}
            meta={[when(entry.at), details?.(entry)]
              .filter(Boolean)
              .join(" · ")}
            badge={entryAmount(entry)}
          />
        ))}
      </RowList>
      {next && (
        <Button onClick={next} disabled={loading} aria-busy={loading}>
          Show more
        </Button>
      )}
    </>
  );
}

export const creditBalanceLine = (b: CreditBalance) =>
  [
    `${creditWords(b.available)} left`,
    `${b.used} used`,
    `${b.reserved} reserved`,
    `${b.grantBalance} from grants`,
  ].join(" · ");
