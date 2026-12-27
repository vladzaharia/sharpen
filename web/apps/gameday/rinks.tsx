import {
  Link,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useState } from "react";
import {
  guideId,
  type RinkGuideId,
  rinkGuide,
} from "../../../src/core/rink-guides";
import { RinkPages } from "../../rinks/pages";
import { useRinkNavigation } from "../../rinks/section";
import { RinkSide } from "../../rinks/side";
import { rallyRink, rallyRinks } from "../../routes";
import type { SideProps } from "../../shell/area";
import { Missing } from "../../shell/missing";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useGameRead } from "./data";
import { rallyRoom } from "./frame";
import { gameTitle, useOnline } from "./gameday";
import { privateGameUnavailable } from "./ops";

/** All rinks, and the guide of one. */
export function RinksPage() {
  const { guild } = useWorkspace();
  const { rink } = useParams({ strict: false }) as { rink?: string };
  const { pad, team } = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();
  const navigation = useRinkNavigation();
  const id = guideId(rink);
  const search = scopedSearch({}, guild, { team });
  if (rink && (!id || !rinkGuide(id)))
    return (
      <Missing
        what="Rink"
        action={
          <Link className="er__btn" to={rallyRinks} search={search} replace>
            All rinks
          </Link>
        }
      />
    );
  const place = (to?: RinkGuideId) =>
    to
      ? { to: rallyRink, params: { rink: to }, search }
      : { to: rallyRinks, search };
  return (
    <RinkPages
      id={id}
      pad={pad}
      browse={(next) => void navigate(place(next))}
      hrefOf={(next) => router.buildLocation(place(next)).publicHref}
      navigation={navigation}
    />
  );
}

/** The guide of one rink beside a page. A game that is open gives it its room. */
export function RinkBeside({ rest, onClose }: SideProps) {
  const { guild } = useWorkspace();
  const { gameId } = useParams({ strict: false });
  const { replyGame, team } = useSearch({ strict: false });
  const [id] = useState(gameId ?? replyGame);
  const online = useOnline();
  const query = useGameRead(guild, id, online);
  const navigate = useNavigate();
  // A refused read must never bring back a room.
  const game =
    query.data?.guildId === guild &&
    query.data.id === id &&
    !privateGameUnavailable(query.error)
      ? query.data
      : undefined;
  return (
    <RinkSide
      rest={rest}
      waiting={!!id && !query.data && query.isLoading && !query.failureCount}
      match={
        game?.rink
          ? {
              rink: game.rink,
              title: gameTitle(game),
              context: rallyRoom(game, guild),
            }
          : undefined
      }
      onClose={onClose}
      onLarge={(rink, at) =>
        void navigate({
          to: rallyRink,
          params: { rink },
          search: scopedSearch({}, guild, { team, ...at, side: undefined }),
        })
      }
    />
  );
}
