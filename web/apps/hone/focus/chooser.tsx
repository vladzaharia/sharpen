import { useState } from "react";
import {
  Button,
  Empty,
  ListRow,
  RowList,
  SearchField,
} from "../../../../packages/ui/src";
import type { Opportunity } from "../../../../src/team/coaching/learning-types";
import { count } from "../../../../src/team/coaching/reads";
import { positionName } from "../../../../src/training/platform";
import { plural, stamp } from "../../../team/format";
import { clubDates } from "../club-zone";
import { Choose } from "../find";
import { replayClock } from "../replay/clock";
import { examples, type Filters, kind, sources } from "./model";
import { type Moment, Still } from "./moments";

export type Scope = "personal" | "team" | "recap";

type Props = {
  cards: Opportunity[];
  current?: string;
  initial: Filters;
  busy: boolean;
  still: (card: Opportunity, recording?: string) => Moment | undefined;
  onPick: (id: string, filters: Filters) => void;
};

export function Finder({
  cards,
  current,
  initial,
  busy,
  still,
  onPick,
}: Props) {
  const [filters, set] = useState(initial);
  const results = examples(cards, filters);
  const recordings = [
    ...new Map(
      cards.flatMap((c) => c.samples.map((s) => [s.game, s] as const)),
    ).values(),
  ].sort((a, b) => b.startsAt - a.startsAt);
  const date = clubDates(recordings.map((s) => s.startsAt));
  const source = [...new Set(cards.map((c) => c.source))];
  const kinds = [...new Set(cards.map(kind))].sort((a, b) =>
    a.localeCompare(b, "en"),
  );
  const roles = [...new Set(cards.map((c) => c.role))];
  function filter(
    key: keyof Filters,
    label: string,
    options: { value: string; label: string }[],
  ) {
    if (options.length < 2 && !filters[key]) return null;
    return (
      <Choose
        label={label}
        options={["Any", ...options]}
        value={filters[key]}
        set={(value) => set({ ...filters, [key]: value })}
      />
    );
  }
  return (
    <div className="hf-finder">
      <SearchField
        label="Find a play"
        hideLabel
        placeholder="Find a play"
        value={filters.query ?? ""}
        onChange={(e) => set({ ...filters, query: e.currentTarget.value })}
      />
      <div className="hf-filters">
        {filter(
          "recording",
          "Recording",
          recordings.map((s) => ({
            value: s.game,
            label: `${stamp(s.startsAt, Date.now() / 1000)} · ${s.title}`,
          })),
        )}
        {filter(
          "source",
          "Source",
          source.map((id) => ({ value: id, label: sources[id] })),
        )}
        {filter(
          "kind",
          "Kind",
          kinds.map((id) => ({ value: id, label: id })),
        )}
        {filter(
          "role",
          "Role",
          roles.map((id) => ({ value: id, label: positionName(id) })),
        )}
      </div>
      <div className="hf-line">
        <strong role="status">{plural(results.length, "example")}</strong>
        <Button
          variant="quiet"
          onClick={() => set({})}
          disabled={!Object.values(filters).some(Boolean)}
        >
          Clear filters
        </Button>
      </div>
      {results.length ? (
        <RowList label="Examples" cells={{ lead: true }}>
          {results.map((c) => {
            const s =
              c.samples.find((x) => x.game === filters.recording) ??
              c.samples[0];
            if (!s) return null;
            const time =
              s.jump && s.jump.kind !== "report"
                ? replayClock(s.jump.at)
                : undefined;
            const summary = [c.title, time, s.count && count(s.count)]
              .filter(Boolean)
              .join(" · ");
            const meta = [
              sources[c.source],
              positionName(c.role),
              date(s.startsAt),
              s.title,
            ].join(" · ");
            return (
              <ListRow
                key={c.id}
                item={c.id}
                lead={
                  <span className="hf-still">
                    <Still card={c} moment={still(c, filters.recording)} />
                  </span>
                }
                name={summary}
                meta={meta}
                open={
                  <button
                    type="button"
                    disabled={busy}
                    aria-current={current === c.id || undefined}
                    aria-label={`${summary} · ${meta}`}
                    onClick={() => onPick(c.id, filters)}
                  />
                }
              />
            );
          })}
        </RowList>
      ) : (
        <Empty>No matching examples</Empty>
      )}
    </div>
  );
}
