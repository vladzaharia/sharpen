import type { Access } from "../core/access";
import type { Core } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { says } from "../discord/refusals";
import { InputError } from "../errors";
import type { Interaction } from "../protocol";
import type { Actor } from "../settings";
import { DM_ID } from "./dm";

// Cards, feeds and handlers all use these checks. They must not load the
// dispatcher before its action tables have finished initializing.
/**
 * Server components: `tm:<scope>:<subject>[:<action>[:<arg>]]` (design 8.9).
 * The grammar is fixed from T06 on; later packages only register handlers.
 */
export const TEAM_SCOPES = [
  "game",
  "alert",
  "rules",
  "offer",
  "me",
  "join",
] as const;
export type TeamScope = (typeof TEAM_SCOPES)[number];
export const TEAM_ID =
  /^(?=.{1,100}$)tm:([a-z]{1,20}):([0-9a-z._-]{1,40})(?::([a-z-]{1,20})(?::([0-9a-z._-]{1,40}))?)?$/;

export type TeamTarget = {
  scope: TeamScope | "dm";
  subject: string;
  action?: string;
  arg?: string;
};
export type TeamContext = {
  core: Core;
  i: Interaction;
  actor: Actor;
  access: Access;
  /** In a direct message: no Open Profile row, and the DM updates in place. */
  dm: boolean;
  target: TeamTarget;
};
export type TeamHandler = (context: TeamContext) => object;

export function parseTeamId(customId: string): TeamTarget | null {
  const dm = DM_ID.exec(customId);
  if (dm)
    return {
      scope: "dm",
      subject: dm[2] ?? "",
      action: dm[3],
      ...(dm[4] && { arg: dm[4] }),
    };
  const match = TEAM_ID.exec(customId);
  if (!match || !TEAM_SCOPES.includes(match[1] as TeamScope)) return null;
  return {
    scope: match[1] as TeamScope,
    subject: match[2] ?? "",
    action: match[3],
    arg: match[4],
  };
}

/** The Workshop's own reply for a control it does not know. */
export const unknownControl = () =>
  new InputError(
    "This control is no longer available.",
    undefined,
    says("outdated_button", {}),
  );

export const teamOwns = (i: Interaction) =>
  ((i.type === 2 || i.type === 4) && i.data?.name === "rules") ||
  (i.type === 2 &&
    [
      "team",
      "next",
      "calendar",
      "everything",
      "Stats",
      "Ask to sub",
      "Answer for them",
      "Take as an answer",
    ].includes(i.data?.name ?? "")) ||
  ((i.type === 3 || i.type === 5) &&
    (i.data?.custom_id ?? "").startsWith("tm:"));

/** Whether this server has Teams on (kv `modules`; on unless a manager turned it off). */
export const teamOn = (core: Core) => moduleOn(modulesOf(core.storage), "team");
export const teamBroken = (core: Core) =>
  core.storage.kv.get("module-broken:team") !== undefined;
