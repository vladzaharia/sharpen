import { storedJerseys } from "../core/jerseys";
import type { Core } from "../core/module";
import { TeamLogos } from "../core/team-logos";
import { LEAGUE_SOURCE_IDS } from "../team/league/sources";
import { writable } from "./draw";
import type { PictureClub, PictureLogo } from "./spec";

/** At most three letters from a name: the first of each word, or the start of its only one. */
export function clubLetters(name: string) {
  const parts = writable(name).split(" ").filter(Boolean);
  const [first = ""] = parts;
  return (parts.length > 1 ? parts.map((part) => [...part][0]).join("") : first)
    .slice(0, 3)
    .toUpperCase();
}

type TeamRow = {
  name: string;
  label_color: string;
  jerseys: string | null;
  logo_source: string;
  upload_image: string | null;
  league_image: string | null;
};

/** A team of this server, or nothing when there is no such team. */
export function teamClub(core: Core, teamId: string): PictureClub | undefined {
  const team = core.storage.sql
    .exec<TeamRow>(
      "SELECT name, label_color, jerseys, logo_source, upload_image, league_image FROM teams WHERE id = ?",
      teamId,
    )
    .toArray()[0];
  if (!team) return;
  const colors = storedJerseys(team.jerseys)?.jerseyColors.home;
  const logo: PictureLogo | undefined =
    team.logo_source === "upload" && team.upload_image
      ? { hash: team.upload_image, from: "team" }
      : team.league_image
        ? { hash: team.league_image, from: "league" }
        : undefined;
  return {
    name: team.name,
    short: clubLetters(team.name),
    primary: colors?.primary ?? team.label_color,
    ...(colors && { secondary: colors.secondary }),
    ...(logo && { logo }),
  };
}

const LOGO_MS = 3000;

/** The result of `work`, or a failure after `ms`. */
export async function within<T>(work: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Took too long")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Where a logo's bytes are: this object's store, else the league source's own. */
export async function logoBytes(
  core: Core,
  ref: PictureLogo,
): Promise<{ bytes: ArrayBuffer; mime: string } | null> {
  const stored = new TeamLogos(core.storage.sql).image(ref.hash);
  if (stored || ref.from === "team") return stored;
  const feeds = core.env?.LEAGUE_FEEDS;
  if (!feeds) return null;
  for (const provider of ref.provider ? [ref.provider] : LEAGUE_SOURCE_IDS) {
    const image = await within(
      feeds.getByName(provider).image(ref.hash),
      LOGO_MS,
    );
    if (image) return image;
  }
  return null;
}
