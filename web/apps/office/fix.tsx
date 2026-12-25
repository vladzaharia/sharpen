import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  CalendarSync,
  CircleDot,
  ClipboardPen,
  Hash,
  Inbox,
  LayoutGrid,
  MapPin,
  MessageSquareWarning,
  Shield,
  TriangleAlert,
  Trophy,
  Unplug,
  Users,
} from "lucide-react";
import type { ReactElement } from "react";
import { Fault, WasNow } from "../../../packages/ui/src";
import {
  counted,
  MODULE_NAMES,
  NO_CHANNEL,
  POST_FAILED_LABEL,
  resultAction,
} from "../../../src/copy";
import { clock, dayLabel } from "../../../src/core/game-clock";
import { Crest, clubCrest } from "../../brand";
import { stamp } from "../../team/format";
import { useScheduleWrite } from "../../team/schedule";
import { Button, toast, when } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { answeredHere, gameName, type Job, jobId, jobTone } from "./jobs";
import { dayName } from "./lanes";
import { changeOf, type Held, type LeagueData } from "./league-changes";
import { tellsLine } from "./told";
import type { WeekGame, WeekTeam } from "./week";

/** The pinned message people book from. */
const BOOKING_PANEL = "Booking panel";

export type OfficeJob = Job<Held, WeekGame>;

/** The first three by name, then how many more. */
const named = (names: readonly string[]) =>
  [
    ...names.slice(0, 3),
    ...(names.length > 3 ? [`${names.length - 3} more`] : []),
  ].join(", ");

/** One row for each thing that waits, with its fix. */
export function Fixes({
  jobs,
  teams,
  league,
  zone,
  paused,
  busy,
  retry,
  done,
}: {
  jobs: OfficeJob[];
  teams: WeekTeam[];
  league?: LeagueData;
  zone: string;
  paused: boolean;
  busy: boolean;
  /** Reads the page again. */
  retry: () => void;
  done: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const link = scopedSearch(search, guild);
  const write = useScheduleWrite(guild, league?.csrf ?? "", "team-league");
  const team = (id?: string | null) => teams.find((item) => item.id === id);
  const crest = (of: WeekTeam | undefined, other: ReactElement) =>
    of ? <Crest team={clubCrest(of)} size={32} decorative /> : other;
  const failed = (error: Error) => toast(error.message, "error");
  const go = (words: string, to: ReactElement, main = true) => (
    <to.type
      {...(to.props as object)}
      className={`button button--${main ? "primary" : "secondary"}`}
    >
      {words}
    </to.type>
  );
  const decide = (change: Held, decision: "apply" | "keep") =>
    write.mutate(
      {
        action: "league-decide",
        id: change.id,
        decision,
        target: undefined,
        seenAt: change.seenAt ?? undefined,
      },
      {
        onSuccess: () => {
          toast(decision === "keep" ? "Kept." : "Saved.");
          document.getElementById("shell-heading")?.focus();
          done();
        },
        onError: failed,
      },
    );

  const face = (
    job: OfficeJob,
    first: boolean,
  ): Omit<React.ComponentProps<typeof Fault>, "tone"> => {
    switch (job.kind) {
      case "rings-unknown":
        return {
          name: "Couldn’t check ring life",
          sign: <CircleDot />,
          action: (
            <Button
              variant={first ? "primary" : "secondary"}
              disabled={busy}
              onClick={retry}
            >
              Try again
            </Button>
          ),
        };
      case "unavailable":
        return {
          name: `${MODULE_NAMES[job.module]} is unavailable`,
          sign: <Unplug />,
          action: go(
            "Settings",
            <Link
              to="/settings/$section"
              params={{ section: job.module === "team" ? "teams" : job.module }}
              search={link}
            />,
            first,
          ),
        };
      case "sync": {
        const { source } = job;
        const good = source.attempts.findLast((a) => a.outcome === "Updated");
        const own = league?.teams.find((item) => item.id === job.team);
        const again = own?.canSync && league?.features.sync ? own : undefined;
        return {
          name: `${source.name} ${source.task.toLowerCase()} failed`,
          since: [
            source.latest?.reason,
            good && `Last updated ${when(good.at / 1000, zone)}`,
          ]
            .filter(Boolean)
            .join(" · "),
          sign: crest(team(job.team), <CalendarSync />),
          action: (
            <>
              {again && (
                <Button
                  variant={first ? "primary" : "secondary"}
                  disabled={paused || league?.paused || write.isPending}
                  onClick={() =>
                    write.mutate(
                      { action: "sync-now", teamId: again.id },
                      {
                        onSuccess: () => {
                          toast(
                            `Checking the league for ${again.name}.`,
                            "neutral",
                          );
                          done();
                        },
                        onError: failed,
                      },
                    )
                  }
                >
                  Try again
                </Button>
              )}
              {go(
                "Details",
                <Link
                  to="/sync-history"
                  search={{ ...link, source: source.id }}
                />,
                first && !again,
              )}
            </>
          ),
        };
      }
      case "game-post": {
        const { game } = job;
        return {
          name: gameName(team(game.teamId)?.name, game.opponent),
          since: `Game post failed · ${stamp(game.startsAt, Date.now() / 1000, zone)}`,
          sign: crest(team(game.teamId), <MessageSquareWarning />),
          action: go(
            "Open game",
            <Link
              to="/games/$gameId"
              params={{ gameId: game.id }}
              search={link}
            />,
            first,
          ),
        };
      }
      case "session-post": {
        const { session } = job;
        return {
          name: session.description || `${MODULE_NAMES.sharpening} session`,
          since: `${POST_FAILED_LABEL} · ${stamp(session.startsAt, Date.now() / 1000, zone)}`,
          sign: <MessageSquareWarning />,
          action: go(
            "Open session",
            <Link
              to="/events/$eventId"
              params={{ eventId: session.id }}
              search={link}
            />,
            first,
          ),
        };
      }
      case "result": {
        const [game] = job.games;
        const one = job.games.length === 1 ? game : undefined;
        const name = (of: typeof game) =>
          of ? gameName(team(of.teamId)?.name, of.opponent) : "";
        return {
          name: one
            ? name(one)
            : counted(
                job.games.length,
                "game without a score",
                "games without a score",
              ),
          since: one
            ? `No score · ${stamp(one.startsAt, Date.now() / 1000, zone)}`
            : named(job.games.map(name)),
          sign: one ? (
            crest(team(one.teamId), <ClipboardPen />)
          ) : (
            <ClipboardPen />
          ),
          action: one
            ? go(
                resultAction(false),
                <Link
                  to="/games/$gameId"
                  params={{ gameId: one.id }}
                  search={{ ...link, range: "past", action: "result" }}
                />,
                first,
              )
            : go(
                "Open games",
                <Link to="/games" search={{ ...link, range: "past" }} />,
                first,
              ),
        };
      }
      case "no-channel":
        return {
          name: job.team.name,
          since: NO_CHANNEL,
          sign: crest(team(job.team.id), <Hash />),
          action: go(
            "Choose channel",
            <Link
              to="/teams/$teamId"
              params={{ teamId: job.team.id }}
              search={{ ...link, action: "channel" }}
            />,
            first,
          ),
        };
      case "booking-panel":
        return {
          name: BOOKING_PANEL,
          since: POST_FAILED_LABEL,
          sign: <MessageSquareWarning />,
          action: go(
            "Open posts",
            <Link
              to="/settings/$section"
              params={{ section: "sharpening" }}
              search={{ ...link, part: "posts" }}
            />,
            first,
          ),
        };
      case "change": {
        const { change } = job;
        const words = changeOf(change, zone);
        // A new time is the news: the game by name, and when it is now.
        const moved =
          change.kind === "edited" &&
          change.field === "time" &&
          change.leagueAt != null
            ? `${change.opponent || "Practice"} moved to ${clock(change.leagueAt, zone)}, ${dayLabel(change.leagueAt, Date.now() / 1000, zone)}`
            : undefined;
        const tells =
          answeredHere(job.change) && job.change.tells
            ? tellsLine(job.change.tells, true)
            : "";
        return {
          name: moved ?? words.title,
          since: moved ? (
            [
              change.startsAt != null &&
                `Was ${stamp(change.startsAt, Date.now() / 1000, zone)}`,
              tells,
            ]
              .filter(Boolean)
              .join(". ")
          ) : words.now ? (
            <>
              <WasNow was={words.was} now={words.now} />
              {answeredHere(job.change) &&
                job.change.startsAt !== null &&
                ` ${dayName(job.change.startsAt, zone)}`}
              {tells && `. ${tells}`}
            </>
          ) : (
            [words.rest, tells].filter(Boolean).join(". ")
          ),
          sign: crest(
            teams.find((item) => item.name === job.change.team),
            <Trophy />,
          ),
          action: answeredHere(job.change) ? (
            <>
              <Button
                variant={first ? "primary" : "secondary"}
                disabled={paused || league?.paused || write.isPending}
                onClick={() => decide(job.change, "apply")}
              >
                {words.apply}
              </Button>
              <Button
                variant="secondary"
                disabled={paused || league?.paused || write.isPending}
                onClick={() => decide(job.change, "keep")}
              >
                {words.keep}
              </Button>
            </>
          ) : (
            go(
              "Review",
              <Link
                to="/league"
                search={{
                  ...link,
                  part: "review",
                  change: String(job.change.id),
                }}
              />,
              first,
            )
          ),
        };
      }
      case "changes":
        return {
          name: counted(
            job.count,
            job.more ? "more league change" : "league change",
          ),
          sign: <Trophy />,
          action: go(
            "Review",
            <Link to="/league" search={{ ...link, part: "review" }} />,
            first,
          ),
        };
      case "likely": {
        const { warning } = job;
        return {
          name: `Likely suspension: ${warning.name}`,
          since: `${warning.offence}, ${dayLabel(Date.parse(`${warning.date}T12:00:00Z`) / 1000, Date.now() / 1000, "UTC")}`,
          sign: crest(team(warning.teamId), <TriangleAlert />),
          action: go(
            "Review",
            <Link
              to="/suspensions"
              search={{
                ...link,
                team: warning.teamId,
                player: warning.personId,
              }}
            />,
            first,
          ),
        };
      }
      case "review":
        return {
          name: counted(
            job.names.length,
            "player to review",
            "players to review",
          ),
          since: named(job.names),
          sign: <Users />,
          action: go(
            "Review",
            <Link to="/people" search={{ ...link, show: "decide" }} />,
            first,
          ),
        };
      case "requests":
        return {
          name: counted(job.count, "hollow request"),
          since:
            job.names && job.since
              ? `${named(job.names)} · since ${dayLabel(job.since / 1000, Date.now() / 1000, zone)}`
              : undefined,
          sign: <Inbox />,
          action: go("Answer", <Link to="/requests" search={link} />, first),
        };
      case "rings":
        return {
          name: counted(job.count, "low ring"),
          sign: <CircleDot />,
          action: go("Hollows", <Link to="/hollows" search={link} />, first),
        };
      case "setup":
        return {
          name: `${MODULE_NAMES[job.module]} setup is not finished`,
          since: counted(job.steps, "step left", "steps left"),
          sign: <LayoutGrid />,
          action: go("Continue", <Link to="/setup" search={link} />, first),
        };
      case "no-teams":
        return {
          name: "No teams",
          sign: <Shield />,
          action: go(
            "Add team",
            <Link to="/teams" search={{ ...link, action: "add-team" }} />,
            first,
          ),
        };
      case "no-sessions":
        return {
          name: "No sessions",
          sign: <CalendarClock />,
          action: go(
            "Schedule",
            <Link to="/sessions" search={{ ...link, view: "schedule" }} />,
            first,
          ),
        };
      case "no-rinks":
        return {
          name: "No rinks",
          sign: <MapPin />,
          action: go(
            "Choose rinks",
            <Link
              to="/settings/$section"
              params={{ section: "ice-times" }}
              search={{ ...link, part: "rinks" }}
            />,
            first,
          ),
        };
    }
  };
  return (
    <ul className="office-week__fixes">
      {jobs.map((job, n) => (
        <Fault key={jobId(job)} tone={jobTone(job)} {...face(job, n === 0)} />
      ))}
    </ul>
  );
}
