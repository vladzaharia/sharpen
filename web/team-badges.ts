import { CANT_ADD, NO_THREAD } from "../src/copy";
import type { Workshop } from "../src/workshop";

export type Link = Awaited<ReturnType<Workshop["teamLinks"]>>["links"][number];
/** What the badges read of the Teams page; kept apart from the client so tests can use it. */
type Teams = {
  guildRoleIds: string[];
  channels: { id: string; state: string }[] | null;
};

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

export function roleGone(data: Teams, role: Link["roles"][number]) {
  return !!role.conflict || !data.guildRoleIds.includes(role.id);
}

/** True when the stored channel cannot be posted to: the guild lost it, the bot lost access, or a check said so. */
export function channelBroken(data: Teams, link: Link) {
  if (!link.channelId) return false;
  const live = data.channels?.find((channel) => channel.id === link.channelId);
  if (data.channels && !live) return true;
  return live ? live.state === "no-access" : !!link.channelConflict;
}

/** Whether the team posts to the Game posts or Announcements channel instead of its own. */
export const diverted = (link: Link) =>
  !!link.effective && link.effective.via !== "team.channel";

/** The worst problem of a team, or none. One function for every surface that shows it. */
export function teamProblem(
  data: Teams,
  link: Link,
):
  | "Can't post"
  | "No channel"
  | "No roles"
  | typeof NO_THREAD
  | typeof CANT_ADD
  | undefined {
  // A broken own channel is no problem while the posts divert to a working fallback.
  if (link.channelId && !diverted(link) && channelBroken(data, link))
    return "Can't post";
  if (!link.channelId && !link.effective) return "No channel";
  if (!link.roles.some((role) => !roleGone(data, role))) return "No roles";
  if (link.thread) return NO_THREAD;
  if (link.unadded.length) return CANT_ADD;
  return undefined;
}

/** Who the Captains thread could not add: their names, or a count when there are many or a name is not known. */
export const unaddedNames = (link: Link) =>
  link.unadded.length <= 3 && link.unadded.every(Boolean)
    ? link.unadded.join(", ")
    : plural(link.unadded.length, "person", "people");

export type TeamBadge = {
  problem: NonNullable<ReturnType<typeof teamProblem>>;
  text: string;
  /** The badge state whose tone the row shows. */
  state: "cant-post" | "no-roles" | "no-channel" | "no-thread" | "cant-add";
};

const PROBLEM_STATE: Record<
  NonNullable<ReturnType<typeof teamProblem>>,
  TeamBadge["state"]
> = {
  "Can't post": "cant-post",
  "No roles": "no-roles",
  "No channel": "no-channel",
  [NO_THREAD]: "no-thread",
  [CANT_ADD]: "cant-add",
};

/** Every badge a team row shows: its worst problem, and who the thread could not add whatever else is wrong. */
export function teamBadges(data: Teams, link: Link): TeamBadge[] {
  const problem = teamProblem(data, link);
  const badges: TeamBadge[] = [];
  if (problem && problem !== CANT_ADD)
    badges.push({
      problem,
      text: problem,
      state: PROBLEM_STATE[problem],
    });
  if (link.unadded.length)
    badges.push({
      problem: CANT_ADD,
      text: `${CANT_ADD} ${unaddedNames(link)}`,
      state: "cant-add",
    });
  return badges;
}
