/** The two buttons of a request's message. The same answer as the pages'. */
import { InputError } from "../errors";
import { rankRoles } from "./card";
import type { TeamHandler } from "./discord-controls";
import { gameWho } from "./games";
import { joinMessage } from "./join-post";
import { answerJoin } from "./join-requests";

export const joinPress: TeamHandler = ({ core, actor, access, target }) => {
  const { action, subject } = target;
  if (action !== "accept" && action !== "decline")
    throw new InputError("This control is no longer available.");
  const sql = core.storage.sql;
  answerJoin(
    core,
    gameWho(sql, rankRoles(core), access, actor),
    { id: subject, accept: action === "accept" },
    Math.floor(Date.now() / 1000),
  );
  return { type: 7, data: joinMessage(core, subject) };
};
