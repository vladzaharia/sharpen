import {
  type CreditEntry,
  type CreditStatement,
  creditMonthName,
  entryAmount,
  entryName,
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
