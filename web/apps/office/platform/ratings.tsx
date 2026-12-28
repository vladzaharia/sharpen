import { useInfiniteQuery } from "@tanstack/react-query";
import { Button, ListRow, RowList } from "../../../../packages/ui/src";
import { RATING_REASONS, RATINGS_HEADING } from "../../../../src/copy";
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

function since({ since, nth }: RatingVersion, today: Today) {
  if (!since) return nth ? `Earlier version ${nth}` : "Earlier version";
  const words = `Since ${dateLabel(since, today)}`;
  return nth ? `${words}, version ${nth}` : words;
}

/** The version within a comment's line: "version since Dec 20", "earlier version". */
function version(of: RatingVersion, today: Today) {
  const words = since(of, today);
  return of.since
    ? `version ${words.charAt(0).toLowerCase()}${words.slice(1)}`
    : words.charAt(0).toLowerCase() + words.slice(1);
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

function Comments({
  comments,
  today,
}: {
  comments: PlatformRatings["comments"];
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
          meta={[
            dateLabel(one.day, today),
            KINDS.find(([kind]) => kind === one.kind)?.[1],
            ROLES[one.role],
            one.verdict === "up" ? "Thumbs up" : "Thumbs down",
            one.reason && RATING_REASONS[one.reason],
            version(one, today),
          ]
            .filter(Boolean)
            .join(", ")}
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
      <h2>Comments</h2>
      {missed && <FailedRead strip what="comments" retry={again} />}
      {comments.length > 0 && <Comments comments={comments} today={today} />}
      {more && (
        <div className="platform-more">
          <Button disabled={loading} onClick={more}>
            {loading ? "Loading" : "Load more"}
          </Button>
        </div>
      )}
    </section>
  );
  return left && right ? (
    <div className="platform-split">
      {left}
      {right}
    </div>
  ) : (
    <>
      {left}
      {right}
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
