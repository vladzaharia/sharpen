import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Button,
  Chips,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import {
  IDEA_VERDICTS,
  IDEAS_NOTE,
  NOT_READ,
  notReadSince,
  notShown,
  RATING_REASONS,
  RATING_TOPICS,
  RATINGS_HEADING,
} from "../../../../src/copy";
import { dateLabel, gameDateTime } from "../../../../src/core/game-clock";
import type {
  PlatformRatings,
  RatingVersion,
} from "../../../../src/platform-ratings";
import type {
  RateKind,
  Reason,
} from "../../../../src/team/coaching/rating-types";
import { get } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { Sign } from "../../../shell/sign";
import { EmptyPage, FailedRead } from "../states";
import { once, Screen } from "./parts";

/** A share of fewer ratings than this says nothing, so only the counts stand. */
const SHARE_FROM = 20;

const KINDS: [RateKind, string, string][] = [
  ["play", "Play", "Plays"],
  ["step", "Next step", "Next steps"],
  ["habit", "Opponent habit", "Opponent habits"],
  ["lineup", "Lineup swap", "Lineup swaps"],
  ["review", "Review", "Reviews"],
];
const ROLES = {
  player: "Player",
  captain: "Captain",
  coach: "Administrator",
} as const;
const REASONS = Object.keys(RATING_REASONS) as Reason[];

type Today = Parameters<typeof dateLabel>[1];

/** A day that stays on one line. */
const onDay = (day: string, today: Today) =>
  dateLabel(day, today).replaceAll(" ", "\u00a0");

function since({ since, nth }: RatingVersion, today: Today) {
  if (!since) return nth ? `Earlier version ${nth}` : "Earlier version";
  const words = `Since ${onDay(since, today)}`;
  return nth ? `${words}, version ${nth}` : words;
}

/** The version a comment was about, where it is not the newest: "since Dec 20", "earlier version". */
function older(
  one: PlatformRatings["comments"][number],
  counts: PlatformRatings["counts"],
  today: Today,
) {
  const newest = counts?.find(({ kind }) => kind === one.kind);
  if (newest && newest.since === one.since && newest.nth === one.nth) return;
  const words = since(one, today);
  return words.charAt(0).toLowerCase() + words.slice(1);
}

function Counts({
  counts,
  today,
}: {
  counts: NonNullable<PlatformRatings["counts"]>;
  today: Today;
}) {
  return (
    <div className="platform-column">
      {KINDS.map(([kind, , title]) => {
        const rows = counts.filter((row) => row.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind} className="platform-section">
            <h2>{title}</h2>
            <RowList label={title} cells={{ fact: true }}>
              {rows.map((row) => {
                const name = since(row, today);
                const rated = row.up + row.down;
                return (
                  <ListRow
                    key={name}
                    item={`${kind} ${name}`}
                    className="list-row--wrap"
                    name={name}
                    meta={[
                      `${row.up.toLocaleString("en-US")} up`,
                      `${row.down.toLocaleString("en-US")} down`,
                      ...REASONS.filter((reason) => row.reasons[reason]).map(
                        (reason) =>
                          `${RATING_REASONS[reason]} ${row.reasons[reason]}`,
                      ),
                    ].join(", ")}
                    fact={
                      rated >= SHARE_FROM
                        ? `${Math.round((row.up * 100) / rated)}% up`
                        : null
                    }
                  />
                );
              })}
            </RowList>
          </section>
        );
      })}
    </div>
  );
}

/** A model's proposals. A row opens to the comments it came from. */
function Ideas({ ideas }: { ideas: PlatformRatings["ideas"] }) {
  const [open, setOpen] = useState<number>();
  return (
    <section className="platform-section platform-ideas">
      <h2>Ideas</h2>
      <p className="platform-note">{IDEAS_NOTE}</p>
      <RowList label="Ideas" cells={{ fact: true, last: true }}>
        {ideas.map((idea, at) => (
          <ListRow
            // Nothing names an idea, and they are read whole.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={at}
            item={at}
            className="list-row--wrap"
            // The sign points down once the comments stand under the idea.
            menu={
              open === at ? (
                <ChevronDown
                  size={18}
                  aria-hidden
                  className="list-row__chevron"
                />
              ) : undefined
            }
            name={<bdi className="platform-words">{idea.change}</bdi>}
            open={
              <button
                type="button"
                aria-expanded={open === at}
                onClick={() => setOpen(open === at ? undefined : at)}
              >
                {null}
              </button>
            }
            fact={IDEA_VERDICTS[idea.verdict]}
            meta={
              <>
                <bdi className="platform-words">{idea.why}</bdi>
                {open === at &&
                  idea.comments.map((words, n) => (
                    <bdi
                      // biome-ignore lint/suspicious/noArrayIndexKey: see above
                      key={n}
                      className="platform-words platform-quote"
                    >
                      {words}
                    </bdi>
                  ))}
              </>
            }
          />
        ))}
      </RowList>
    </section>
  );
}

function Comments({
  comments,
  counts,
  today,
}: {
  comments: PlatformRatings["comments"];
  counts: PlatformRatings["counts"];
  today: Today;
}) {
  return (
    <RowList label="Comments">
      {comments.map((one, at) => (
        <ListRow
          // Nothing names a comment, and a page is only ever added at the end.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          key={at}
          item={at}
          className="list-row--wrap"
          name={<bdi className="platform-words">{one.words}</bdi>}
          meta={
            <span className="platform-said">
              <span>
                {[
                  one.reason
                    ? RATING_REASONS[one.reason]
                    : one.verdict === "up"
                      ? "Thumbs up"
                      : "Thumbs down",
                  KINDS.find(([kind]) => kind === one.kind)?.[1].toLowerCase(),
                  ROLES[one.role].toLowerCase(),
                  one.contradicts && "words contradict the thumb",
                  older(one, counts, today),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
              <span>{onDay(one.day, today)}</span>
            </span>
          }
        />
      ))}
    </RowList>
  );
}

/** What one read holds: the sums, the comments so far, or the one thing to say instead. */
export function Ratings({
  pages,
  today,
  again,
  more,
  loading,
}: {
  pages: PlatformRatings[];
  today: Today;
  again: () => void;
  /** Asks for older comments; absent when there are none. */
  more?: () => void;
  loading?: boolean;
}) {
  const counts = pages[0]?.counts ?? null;
  const comments = pages.flatMap((page) => page.comments);
  const missed = pages.some((page) => page.missed);
  const ideas = pages[0]?.ideas ?? [];
  const unreadSince = pages[0]?.unreadSince;
  const [picked, setPicked] = useState("all");
  // Counted by the server over every comment, loaded here or not.
  const counted = pages[0]?.topics ?? [];
  const unread = counted.find((one) => one.topic === null)?.count;
  const topics = [
    ...counted
      .flatMap(({ topic, count }) =>
        topic
          ? [{ value: String(topic), label: RATING_TOPICS[topic], count }]
          : [],
      )
      .sort((a, b) => b.count - a.count),
    ...(unread ? [{ value: "unread", label: NOT_READ, count: unread }] : []),
  ];
  // A topic that a later read no longer holds narrows nothing.
  const topic = topics.some(({ value }) => value === picked) ? picked : "all";
  const shown =
    topic === "all"
      ? comments
      : comments.filter((one) => (one.topic ?? "unread") === topic);
  const all = counted.reduce((sum, one) => sum + one.count, 0);
  // A chip counts comments that are not loaded yet.
  const hidden =
    (topic === "all"
      ? all
      : (topics.find(({ value }) => value === topic)?.count ?? 0)) -
    shown.length;
  if (!comments.length && !missed && !more) {
    if (!counts) return <FailedRead what="ratings" retry={again} />;
    if (!counts.length)
      return (
        <EmptyPage
          sign={<Sign of="ratings" />}
          action={<Button onClick={again}>Refresh</Button>}
        >
          No ratings yet
        </EmptyPage>
      );
  }
  const left = !counts ? (
    <FailedRead strip what="ratings" retry={again} />
  ) : (
    counts.length > 0 && <Counts counts={counts} today={today} />
  );
  const right = (comments.length > 0 || missed || more) && (
    <section className="platform-section">
      <div className="platform-head">
        <h2>Comments</h2>
        {unreadSince && (
          <Badge tone="warning">
            {notReadSince(onDay(unreadSince, today))}
          </Badge>
        )}
      </div>
      {missed && <FailedRead strip what="comments" retry={again} />}
      {topics.length > 0 && (
        <Chips
          label="Topic"
          single
          value={[topic]}
          onChange={([value]) => setPicked(value ?? "all")}
          options={[
            {
              value: "all",
              label: "All",
              count: all,
            },
            ...topics,
          ]}
        />
      )}
      {shown.length > 0 && (
        <Comments comments={shown} counts={counts} today={today} />
      )}
      {more && (
        <div className="platform-more">
          {hidden > 0 && <span>{notShown(hidden)}</span>}
          <Button disabled={loading} onClick={more}>
            {loading ? "Loading" : "Load more"}
          </Button>
        </div>
      )}
    </section>
  );
  return (
    <>
      {ideas.length > 0 && <Ideas ideas={ideas} />}
      {left && right ? (
        <div className="platform-split">
          {left}
          {right}
        </div>
      ) : (
        <>
          {left}
          {right}
        </>
      )}
    </>
  );
}

/** What people rate about Hone+: the sums by version, and the words they wrote. */
export function RatingsPage() {
  const list = useInfiniteQuery({
    ...once,
    queryKey: ["platform", "ratings"],
    queryFn: ({ pageParam, signal }) =>
      get<PlatformRatings>(
        pageParam
          ? `/api/platform/ratings?after=${encodeURIComponent(pageParam)}`
          : "/api/platform/ratings",
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last: PlatformRatings) => last.next,
  });
  const today = gameDateTime(Date.now() / 1000).toPlainDate();
  return (
    <Screen title={RATINGS_HEADING}>
      <PrivateRead query={list} what="ratings">
        {({ pages }) => (
          <Ratings
            pages={pages}
            today={today}
            again={() => void list.refetch()}
            more={
              list.hasNextPage ? () => void list.fetchNextPage() : undefined
            }
            loading={list.isFetchingNextPage}
          />
        )}
      </PrivateRead>
    </Screen>
  );
}
