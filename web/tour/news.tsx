import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { buttonClass } from "../../packages/ui/src/buttons";
import { Group } from "../../packages/ui/src/group";
import { ListRow, RowList } from "../../packages/ui/src/rows";
import {
  NEWS,
  type NewsApp,
  newsDue,
  newsFor,
  newsId,
} from "../../src/core/news";
import type { TourProgress, TourRank } from "../../src/core/tours";
import { get, post, workspaceKey } from "../client";
import { useSignal } from "../offline/signal";
import { scopedSearch } from "../scoped-search";
import { Styles } from "../shell/styles";
import { Button } from "../ui";
import { useTours } from "./context";
import css from "./news.css?url";

type Record_ = {
  news?: Record<string, TourProgress>;
  ranks?: TourRank[];
  csrf: string;
};

const SURFACES: Record<NewsApp, string> = {
  stride: "player",
  rally: "gameday",
  grind: "sharpening",
  office: "dashboard",
};

const TITLE = "What’s new";

/**
 * The few things that are new in this app, told once: "Got it", or taking a row's action, puts
 * it away on every device. Nothing shows without a record that was read now, so a guest, a
 * failed read and a phone without a signal see nothing.
 */
export function News({
  app,
  guild,
  team,
  plus = false,
}: {
  app: NewsApp;
  guild: string;
  team?: string;
  plus?: boolean;
}) {
  const client = useQueryClient();
  const tours = useTours();
  const { on } = useSignal();
  const surface = SURFACES[app];
  const key = [...workspaceKey(guild), "news", surface, team];
  const record = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      get<Record_>("/api/tours", {
        guild,
        signal,
        values: { surface, team },
      }),
    retry: false,
  });
  const id = newsId(app);
  const { version } = NEWS[app];
  const items = newsFor(app, plus, record.data?.ranks ?? []);
  const read = record.data?.news;
  if (!on || !read || record.isError || !items.length) return null;
  if (!newsDue(app, read[id])) return null;

  const putAway = () => {
    const { csrf, ranks } = record.data as Record_;
    client.setQueryData<Record_>(key, {
      csrf,
      ranks,
      news: {
        ...read,
        [id]: { status: "done", step: 0, version, updatedAt: Date.now() },
      },
    });
    // A save that failed reads the record again, and the panel is back.
    void post("/api/tours", guild, csrf, {
      requestId: crypto.randomUUID(),
      tour: id,
      status: "done",
      step: 0,
      version,
    }).catch(() => client.invalidateQueries({ queryKey: key }));
  };

  return (
    <>
      <Styles href={css} />
      <Group
        className={`news news--${app}`}
        name={TITLE}
        action={<Button onClick={putAway}>Got it</Button>}
      >
        <RowList label={TITLE} cells={{ action: true }}>
          {items.map((item) => {
            const tour = tours?.items.find((t) => t.id === item.tour);
            return (
              <ListRow
                key={item.name}
                name={item.name}
                meta={item.say}
                action={
                  tour ? (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        putAway();
                        tours?.start(tour);
                      }}
                    >
                      Take the tour
                    </Button>
                  ) : item.page ? (
                    <Link
                      className={buttonClass({ variant: "quiet" })}
                      to={item.page as "/"}
                      search={(current) => scopedSearch(current, guild)}
                      onClick={putAway}
                    >
                      {item.open}
                    </Link>
                  ) : undefined
                }
              />
            );
          })}
        </RowList>
      </Group>
    </>
  );
}
