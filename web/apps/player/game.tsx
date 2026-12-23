import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import {
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  Climb,
  Failure,
  Notice,
  Pending,
  Poster,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import { levelOf } from "../../../src/shell/level";
import { ApiError } from "../../client";
import { PLAYER_POLL_MS } from "../../poll";
import { playerPaths } from "../../routes";
import { Place } from "../../shell/place";
import { Styles } from "../../shell/styles";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { useTell } from "../frame";
import { gameQuery, type PlayerGame, type Read } from "./api";
import { PlayerPage, usePlayerIdentity } from "./app";
import { Details } from "./game/details";
import { hasReport } from "./game/final";
import { Room, roomContext } from "./game/room";
import { ShareSheet } from "./game/share";
import { useMatchup } from "./game/state";
import { Story } from "./game/story";
import { useView, ViewContext } from "./game/view";
import { Who } from "./game/who";
import { After } from "./game-after";
import { Before, Unread } from "./game-before";
import styles from "./game-before.css?url";
import { useGameBack } from "./game-link";
import { NoteModal } from "./game-reply";
import { useGameTour } from "./game-tour";
import { scoreOf } from "./next/words";
import { answerScope, GameClock, ordinal } from "./shared";
import { useTripOf } from "./trip";

const GameGuide = lazy(() => import("../../rinks/game"));

export function GamePage() {
  const { guild } = useWorkspace();
  const { gameId = "" } = useParams({ strict: false });
  const { tab } = useSearch({ strict: false });
  const game = useQuery({
    ...gameQuery(guild, gameId),
    enabled: Boolean(gameId),
    staleTime: 0,
    refetchInterval: PLAYER_POLL_MS,
  });
  const read =
    game.data?.guildId === guild && game.data.game.id === gameId
      ? game.data
      : undefined;
  // The row this page was opened from takes the focus again, also after a reload.
  useGameBack(gameId);
  const gone =
    !gameId || (game.error instanceof ApiError && game.error.status === 404);
  if (tab === "rink" && !gone)
    return (
      <Guide read={read} error={game.error} retry={() => void game.refetch()} />
    );
  if (gone) return <Gone />;
  // What was read before stays readable without a signal, or when a read fails.
  if (!read)
    return (
      <Place bare id="game" title="Game" paint="black">
        <Unnamed waiting={!game.isError && !game.isPaused} />
        <Unread
          gameId={gameId}
          error={
            game.isError || game.isPaused
              ? (game.error ?? new Error("Couldn’t load the game."))
              : null
          }
          retry={() => void game.refetch()}
        />
      </Place>
    );
  return (
    <GameClock value={read.serverClock}>
      <Night
        key={`${guild} ${gameId}`}
        data={read}
        wrong={
          game.isError && (
            <Notice tone="error">
              Couldn’t load the game.{" "}
              <button
                type="button"
                className={buttonClass({ variant: "quiet" })}
                onClick={() => void game.refetch()}
              >
                Try again
              </button>
            </Notice>
          )
        }
      />
    </GameClock>
  );
}

function Night({
  data,
  wrong,
}: {
  data: Read<PlayerGame>;
  /** The last read failed; what stands here is from before. */
  wrong: ReactNode;
}) {
  const me = usePlayerIdentity().data;
  const { game, hero } = data;
  const { state, now } = useMatchup(game, hero.stage, {
    expiresAt: data.sharpening?.expiresAt,
  });
  const team = !game.guest && !data.whoIsIn.viewerIsSub && !data.ask;
  const full = useGameTour({
    row: game,
    hero,
    me,
    now,
    ask: data.ask,
    roster: team,
    late: data.runningLate,
  });
  const own = me?.teams.find(({ id }) => id === game.teamId);
  // The header names the team of this game, not the one chosen elsewhere. A guest has none here.
  useTell(
    game.guest
      ? {}
      : {
          themeTeamId: game.teamId,
          team: {
            name: game.teamName,
            logo: game.teamLogo,
            color: game.teamColor,
          },
        },
  );
  const plus = team && !!own && levelOf(own) === "plus";
  const trip = useTripOf()(game);
  useMoved(data, state === "scheduled" || state === "started");
  const view = useMemo(
    () => ({ data, me, now, state, trip, team, plus, full, wrong }),
    [data, me, now, state, trip, team, plus, full, wrong],
  );
  const played =
    (state === "final" || state === "forfeit") &&
    (!!scoreOf(game) || hasReport(data, team));
  return (
    <ViewContext value={view}>
      <Place bare id="game" title="Game" paint="black">
        {played ? <After /> : <Before />}
        {/* A sheet waiting for its styles must not take the page with it. */}
        <Suspense>
          <Sheets played={played} />
        </Suspense>
      </Place>
    </ViewContext>
  );
}

/** Each stands in the address, so Back closes it and a link opens it. */
function Sheets({ played }: { played: boolean }) {
  const { data, team } = useView();
  const detail = usePageDetail("detail");
  const them = team && !!data.opponent?.skaters.length;
  const ended = data.game.state === "final";
  const off = ["cancelled", "postponed"].includes(data.game.state);
  switch (detail.value) {
    case "replies":
      return team ? <Who onClose={detail.close} /> : null;
    case "details":
      // A final with no score and no report has no film on the page.
      return (
        <Details
          coach={ended ? !played : !them && !off}
          onClose={detail.close}
        />
      );
    case "room":
      return <Room onClose={detail.close} />;
    case "story":
      return ended && team && scoreOf(data.game) ? (
        <Story onClose={detail.close} />
      ) : null;
    case "share":
      return ended && scoreOf(data.game) ? (
        <ShareSheet onClose={detail.close} />
      ) : null;
    case "note":
      return team && data.game.mine ? (
        <NoteModal row={data.game} onClose={detail.close} />
      ) : null;
    default:
      return null;
  }
}

/** A move up the waitlist, or onto the bench, is said once. */
function useMoved({ game }: Read<PlayerGame>, active: boolean) {
  const { guild } = useWorkspace();
  const place = game.waitlist?.place ?? null;
  const last = useRef(place);
  const isIn = game.mine?.status === "in";
  useEffect(() => {
    const before = last.current;
    last.current = place;
    if (!active || before === null || before === place) return;
    const scope = answerScope(guild, game.id);
    if (place === null) {
      if (isIn) toast("Moved in.", "success", scope);
    } else if (place < before)
      toast(`${ordinal(place)} on the waitlist.`, "success", scope);
  }, [active, place, isIn, game.id, guild]);
}

/** The header's team is the game's, so its place stays empty until the game is read. */
function Unnamed({ waiting }: { waiting: boolean }) {
  useTell({ teamLoading: waiting });
  return null;
}

function Gone() {
  const back = useGameBack();
  return (
    <Place bare id="game" title="Game" paint="steel">
      <Styles href={styles} />
      <div {...paintProps("steel")} className="stride-game-before__gone">
        <Poster lines={["Gone"]} />
        <Climb>This game is no longer available.</Climb>
        <Link
          className={buttonClass({ variant: "primary", size: "big" })}
          to={back.to}
          params={back.params}
          search={back.search}
          replace
        >
          Back to {back.label}
        </Link>
      </div>
    </Place>
  );
}

function Guide({
  read,
  error,
  retry,
}: {
  read?: Read<PlayerGame>;
  error: Error | null;
  retry(): void;
}) {
  const current = useSearch({ strict: false });
  const { gameId = "" } = useParams({ strict: false });
  const back = useGameBack(gameId);
  return (
    <PlayerPage
      title="Rink guide"
      kind="own"
      sign="games"
      back={
        current.entry === "venue"
          ? back
          : {
              label: "Game",
              to: playerPaths.game,
              params: { gameId },
              search: {
                ...current,
                tab: undefined,
                section: undefined,
                topic: undefined,
              },
              replace: true,
            }
      }
    >
      {read ? (
        <Suspense fallback={<Pending page />}>
          <GameGuide
            rink={read.rink ?? ""}
            title={read.game.teamName}
            context={roomContext(read)}
          />
        </Suspense>
      ) : error ? (
        <Failure error={error} retry={retry} />
      ) : (
        <Pending page />
      )}
    </PlayerPage>
  );
}
