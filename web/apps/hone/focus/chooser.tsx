import { useState } from "react";
import {
  Button,
  Empty,
  Field,
  ListRow,
  Options,
  RowList,
  SearchField,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import type { Opportunity } from "../../../../src/team/coaching/learning-types";
import { count } from "../../../../src/team/coaching/reads";
import { positionName } from "../../../../src/training/platform";
import { plural, stamp } from "../../../team/format";
import { clubDates } from "../club-zone";
import { replayClock } from "../replay/clock";
import { examples, type Filters, kind, sources } from "./model";
import { type Moment, Still } from "./moments";

export type Scope = "personal" | "team" | "recap";
const scopes: Record<Scope, string> = {
  personal: "Mine",
  team: "Team",
  recap: "Recap",
};

type Props = {
  cards: Opportunity[];
  current?: string;
  initial: Filters;
  /** Whose focus can be shown, and which one is. */
  views: Scope[];
  view: Scope | null;
  busy: boolean;
  still: (card: Opportunity, recording?: string) => Moment | undefined;
  onView: (view: Scope) => void;
  onPick: (id: string, filters: Filters) => void;
};

export function Finder({
  cards,
  current,
  initial,
  views,
  view,
  busy,
  still,
  onView,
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
    options: { id: string; name: string }[],
  ) {
    if (options.length < 2 && !filters[key]) return null;
    return (
      <Field label={label}>
        <Options
          empty="Any"
          value={filters[key] ?? ""}
          options={options}
          onChange={(e) => set({ ...filters, [key]: e.currentTarget.value })}
        />
      </Field>
    );
  }
  return (
    <div className="hf-finder">
      {views.length > 0 && (
        <Slab
          label="Focus"
          buttons
          options={views.map((value) => ({ value, label: scopes[value] }))}
          value={view}
          disabled={busy}
          onChange={onView}
        />
      )}
      <div className="hf-filters">
        {filter(
          "recording",
          "Recording",
          recordings.map((s) => ({
            id: s.game,
            name: `${stamp(s.startsAt, Date.now() / 1000)} · ${s.title}`,
          })),
        )}
        {filter(
          "source",
          "Source",
          source.map((id) => ({ id, name: sources[id] })),
        )}
        {filter(
          "kind",
          "Kind",
          kinds.map((id) => ({ id, name: id })),
        )}
        {filter(
          "role",
          "Role",
          roles.map((id) => ({ id, name: positionName(id) })),
        )}
      </div>
      <SearchField
        label="Find a play"
        hideLabel
        placeholder="Find a play"
        value={filters.query ?? ""}
        onChange={(e) => set({ ...filters, query: e.currentTarget.value })}
      />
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
        <Empty>No matching examples.</Empty>
      )}
    </div>
  );
}
