import { useQuery } from "@tanstack/react-query";
import { ListRow, RowList } from "../../../../packages/ui/src";
import { monthOf } from "../../../../src/core/game-clock";
import type { SavedMonth } from "../../../../src/team/coaching/saver";
import { get } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { inside, lately } from "./days";
import { listed } from "./parts";

const WHY: Record<string, string> = {
  // The month, the year and the sign-in.
  month_full: "Out of minutes this month",
  year_low: "Few minutes left this year",
  insufficient_allowance: "Not enough minutes left",
  allowance_unknown: "LiveBarn didn’t say how many minutes are left",
  sign_in_refused: "LiveBarn refused the sign-in",
  sign_in_unanswered: "LiveBarn didn’t answer the sign-in",
  sign_in_failed: "Couldn’t sign in to LiveBarn",
  unauthorized: "LiveBarn refused the sign-in",
  // The game.
  adults: "Not an adult game",
  no_names: "Teams not named yet",
  no_calendar: "Couldn’t read the rink’s calendar",
  shared: "Two games on one sheet",
  sheet: "Moved to another sheet",
  taken: "Another game is saved for this time",
  time: "The time doesn’t fit",
  unlisted: "No longer on the list",
  changed: "The game moved",
  // The film.
  not_saved: "Not saved",
  not_ready: "Not on LiveBarn yet",
  incomplete: "Part of it is missing on LiveBarn",
  unavailable: "LiveBarn didn’t answer",
  restricted: "LiveBarn doesn’t offer it",
  too_large: "The film is too large",
  clock: "LiveBarn’s times are off",
  short: "The film is too short",
  lost: "Paid for, then lost",
  lost_twice: "Paid for, then lost",
  dropped: "Paid for, then lost",
  charge_unconfirmed: "Not known if it was paid for",
  cut_failed: "Couldn’t cut the film",
  store_silent: "Couldn’t reach the saved film",
  storage: "Out of space",
  busy: "Waited for a review",
  late: "Ran out of time",
  old_image: "Waiting for an update",
  no_container: "Saving couldn’t start",
  died: "Saving broke off",
  no_word: "Saving broke off",
  processing_failed: "Saving broke off",
  stopped: "Saving broke off",
};

/** This month's saved film, what it cost and what went wrong last. */
function said({ month, saved, failed, minutes, limit }: SavedMonth) {
  return `Film in ${monthOf(`${month}-01`, true)}: ${[
    `${saved} saved`,
    failed > 0 && `${failed} failed`,
    `${minutes.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")} min`,
  ]
    .filter(Boolean)
    .join(", ")}`;
}
function wrong({ why, start, last }: NonNullable<SavedMonth["last"]>) {
  return [
    WHY[why] ?? "Something went wrong",
    start !== null && `game ${inside(lately(start * 1000))}`,
    `seen ${inside(lately(last * 1000))}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function SavedFilmRows({ month }: { month: SavedMonth }) {
  const { last, unlisted } = month;
  return (
    <>
      <ListRow
        item="saved"
        className="list-row--wrap"
        name={said(month)}
        meta={last && wrong(last)}
      />
      {unlisted.length > 0 && (
        <ListRow
          item="unlisted"
          className="list-row--wrap"
          name={`Not on the list: ${listed.format(unlisted)}`}
        />
      )}
    </>
  );
}

export function SavedFilm() {
  const query = useQuery({
    queryKey: ["platform", "saved-film"],
    queryFn: ({ signal }) =>
      get<SavedMonth>("/api/platform/saved-film", { signal }),
    refetchOnWindowFocus: "always",
  });
  return (
    <PrivateRead query={query} what="film">
      {(month) => (
        <RowList label="Film">
          <SavedFilmRows month={month} />
        </RowList>
      )}
    </PrivateRead>
  );
}
