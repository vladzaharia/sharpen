import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Empty, Group, SearchField } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import type { LeagueRead } from "./league-sync";
import css from "./season.css?url";
import { at, monthName, monthOf, type Span, span } from "./season-lanes";

type Entry = {
  id: string;
  key?: string | null;
  source: string;
  name: string;
  status: string;
  first: number | null;
  last: number | null;
  deleted?: boolean;
};

const dates = (first: number | null, last: number | null, timeZone: string) => {
  if (first === null) return "";
  const format = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone,
  });
  return last !== null && last > first
    ? format
        .formatRange(new Date(first * 1000), new Date(last * 1000))
        .replace(/\s*–\s*/, " to ")
    : format.format(new Date(first * 1000));
};

const RANK: Record<string, number> = {
  running: 0,
  "not-started": 1,
  archived: 2,
};

export function SeasonList({
  data,
  onAdd,
}: {
  data: LeagueRead;
  onAdd?: () => void;
}) {
  const { guild, administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const [draft, setDraft] = useState(search.q ?? "");
  useEffect(() => setDraft(search.q ?? ""), [search.q]);
  useEffect(() => {
    if (draft === (search.q ?? "")) return;
    const timer = setTimeout(
      () =>
        void navigate({
          to: "/league",
          search: scopedSearch(search, guild, {
            part: "seasons",
            q: draft || undefined,
          }),
          replace: true,
          resetScroll: false,
        }),
      180,
    );
    return () => clearTimeout(timer);
  }, [draft, search, guild, navigate]);

  const next = data.newSeason;
  const listed: Entry[] = [...(data.seasons ?? [])];
  if (
    next &&
    !listed.some(
      (season) => (season.key ?? season.id) === (next.key ?? next.id),
    )
  )
    listed.push({
      id: next.id,
      key: next.key,
      source: "",
      name: next.name,
      status: "not-started",
      first: null,
      last: null,
    });
  const deleted: Entry[] =
    administrator && data.connection.admin
      ? (data.deletedSeasons ?? []).map((season) => ({
          ...season,
          deleted: true,
        }))
      : [];
  const all = [...listed, ...deleted];
  const words = draft.trim().toLowerCase();
  const sources = new Set(all.map((season) => season.source).filter(Boolean));
  const match = (season: Entry) =>
    !words ||
    [
      season.id,
      season.name,
      season.source,
      dates(season.first, season.last, data.timeZone),
    ]
      .join(" ")
      .toLowerCase()
      .includes(words);
  const shown = listed
    .filter(match)
    .sort(
      (a, b) =>
        (RANK[a.status] ?? 3) - (RANK[b.status] ?? 3) ||
        (a.status === "archived"
          ? (b.last ?? 0) - (a.last ?? 0)
          : (a.first ?? 0) - (b.first ?? 0)),
    );
  const gone = deleted.filter(match);

  const now = data.now;
  const months = all
    .flatMap((season) => [season.first, season.last])
    .filter((value): value is number => value !== null)
    .concat(now)
    .map((value) => monthOf(value, data.timeZone));
  // Today's flag may stand left of its line, so the line keeps room for it.
  const [from, to] = [Math.min(...months) - 1, Math.max(...months) + 1];
  const room = Math.ceil((to - from) * 0.15);
  const line = span(Math.min(from, monthOf(now, data.timeZone) - room), to);

  if (!all.length)
    return (
      <Empty
        action={
          onAdd && (
            <Button variant="primary" onClick={onAdd}>
              Add from a file
            </Button>
          )
        }
      >
        No seasons yet
      </Empty>
    );

  const rows = (label: string, list: Entry[], head: boolean) => (
    <ul
      className="office-season__lanes office-season__lanes--years"
      aria-label={label}
      data-do
    >
      {head && <Head line={line} now={now} />}
      {list.map((season) => {
        const key = season.key ?? season.id;
        const fresh =
          next !== null &&
          next !== undefined &&
          key === (next.key ?? next.id) &&
          !season.deleted;
        const is = season.deleted
          ? "deleted"
          : season.status === "archived"
            ? "ended"
            : season.status === "running"
              ? "running"
              : "ahead";
        const first = season.first;
        const x = first === null ? 0 : line.x(first);
        const width =
          first === null ? 0 : line.x(season.last ?? first) - x || 0.01;
        const played =
          first === null
            ? 0
            : Math.min(
                1,
                Math.max(
                  0,
                  (now - first) / ((season.last ?? first) - first || 1),
                ),
              );
        const said = [
          sources.size > 1 ? season.source : "",
          dates(season.first, season.last, data.timeZone),
        ]
          .filter(Boolean)
          .join(" · ");
        const link = {
          to: "/league/seasons/$seasonId" as const,
          params: { seasonId: season.id },
          search: scopedSearch(search, guild, {
            season: key,
            q: draft || undefined,
          }),
        };
        return (
          <li key={key} className="office-season__lane">
            <div className="office-season__lane-team">
              <span>
                <Link {...link}>{season.name}</Link>
                {said && <small>{said}</small>}
              </span>
            </div>
            <div className="office-season__run" aria-hidden>
              {line.months
                .filter((month) => month % 3 === 0)
                .map((month) => (
                  <i key={month} className="m" style={at(line.monthX(month))} />
                ))}
              <i className="now" style={at(line.x(now))} />
              {first !== null && (
                <span
                  className="bar"
                  data-is={is}
                  style={at(x, { "--w": width, "--played": played })}
                >
                  {is === "running" && <i />}
                </span>
              )}
            </div>
            <div className="office-season__lane-do">
              {fresh ? (
                <Link className={buttonClass({ variant: "primary" })} {...link}>
                  Set up season
                </Link>
              ) : is === "ended" ? (
                <span>Ended</span>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="office-season__list">
      <Styles href={css} />
      <SearchField
        label="Search seasons"
        hideLabel
        placeholder="Search seasons"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      {shown.length > 0 && rows("Seasons", shown, true)}
      {gone.length > 0 && (
        <Group name="Deleted">
          {rows("Deleted seasons", gone, shown.length === 0)}
        </Group>
      )}
      {!shown.length && !gone.length && (
        <Empty
          action={<Button onClick={() => setDraft("")}>Clear search</Button>}
        >
          No season by that name
        </Empty>
      )}
    </div>
  );
}

function Head({ line, now }: { line: Span; now: number }) {
  return (
    <li className="office-season__lane office-season__lane--head" aria-hidden>
      <span />
      <div className="office-season__run">
        {line.months
          .filter((month) => month % 3 === 0)
          .map((month) => (
            <i
              key={month}
              className="m"
              data-minor={month % 12 !== 0 || undefined}
              style={at(line.monthX(month))}
            >
              {month % 12 === 0 ? month / 12 : monthName(month)}
            </i>
          ))}
        <i className="now" style={at(line.x(now))}>
          <b
            data-left={
              line.x(now) > 0.85 ||
              line.months.some((month) => {
                const gap = line.monthX(month) - line.x(now);
                return month % 12 === 0 && gap > 0 && gap < 0.14;
              }) ||
              undefined
            }
          >
            Today
          </b>
        </i>
      </div>
      <span />
    </li>
  );
}
