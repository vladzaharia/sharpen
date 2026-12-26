/** A game's duties to its Captain: who has each, who is due for the open one, and a change to any other. */

import { DUTY_NAMES, DUTY_SKIPPED, dutyWords } from "../../copy";
import { runMutation } from "../../core/ledger";
import { fact, pick, text } from "../../discord/parts";
import { InputError } from "../../errors";
import { pictured } from "../../pictures/attach";
import { dutyPicture } from "../../pictures/team";
import type { Message } from "../../protocol";
import type { CardGame } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import {
  DUTIES,
  type Duty,
  dutiesOn,
  dutyTurns,
  gameDuties,
  skippedDuties,
} from "../duties";
import { applyDutyPick, dutyVersion } from "../duties-discord";
import { seated } from "../waitlist";
import {
  allowed,
  gid,
  isOpen,
  namesIn,
  nowSeconds,
  partView,
  picked,
  show,
  when,
} from "./part";

const isDuty = (value: string): value is Duty =>
  (DUTIES as readonly string[]).includes(value);

/** The duties part; `focus` is the duty whose players are offered, the first open one without it. */
export function dutiesView(
  context: TeamContext,
  game: CardGame,
  { focus, done, mark }: { focus?: Duty; done?: string; mark?: "denied" } = {},
): Message {
  const sql = context.core.storage.sql;
  const { plain: name, written } = namesIn(sql, game.team_id);
  const on = dutiesOn(sql, game.team_id);
  const skipped = skippedDuties(sql, game.id);
  const held = new Map(
    gameDuties(sql, game.id).map((row) => [row.duty, row.personId]),
  );
  const holder = (duty: Duty, say = name) => {
    const id = held.get(duty);
    return id ? say(id) : skipped.includes(duty) ? DUTY_SKIPPED : "open";
  };
  const open = on.find((duty) => !held.get(duty) && !skipped.includes(duty));
  const shown = focus && on.includes(focus) ? focus : open;
  const picks: ReturnType<typeof pick>[] = [];
  // Nothing is picked for a game that has started or is off.
  const live = isOpen(game, nowSeconds());
  if (live && shown) {
    const current = held.get(shown);
    const version = dutyVersion(sql, game.id, shown);
    const turns = dutyTurns(sql, game.team_id, {
      duty: shown,
      now: nowSeconds(),
    });
    const last = (id: string) => turns.get(id)?.last ?? 0;
    // Longest without it first.
    const due = [...seated(sql, game.id)].sort(
      (a, b) => last(a) - last(b) || name(a).localeCompare(name(b)),
    );
    const options = [
      ...(current || skipped.includes(shown)
        ? [{ label: dutyWords.open, value: `open.${version}` }]
        : []),
      ...due.map((id) => ({
        label: name(id),
        value: `${id}.${version}`,
        note: last(id)
          ? dutyWords.last(when({ ...game, starts_at: last(id) }))
          : dutyWords.never,
      })),
    ].slice(0, 25);
    if (options.length)
      picks.push(
        pick(
          gid(game.id, `set-duty:${shown}`),
          dutyWords.who[shown],
          options,
          current ? `${current}.${version}` : undefined,
        ),
      );
  }
  const others = on.filter((duty) => duty !== shown);
  if (live && others.length)
    picks.push(
      pick(
        gid(game.id, "duty"),
        dutyWords.change(others.map((duty) => DUTY_NAMES[duty].toLowerCase())),
        others.map((duty) => ({
          label: DUTY_NAMES[duty],
          value: duty,
          note: holder(duty),
          emoji: `duty_${duty}` as const,
        })),
      ),
    );
  const head =
    live && open
      ? dutyWords.nobody(DUTY_NAMES[open].toLowerCase(), when(game))
      : dutyWords.head(when(game));
  const told = live && open ? open : focus && held.get(focus) ? focus : on[0];
  return pictured(
    partView(context, game, "duties", {
      done,
      mark,
      body: [
        text(`### ${head}`),
        text(
          on
            .map((duty) =>
              fact(`duty_${duty}`, DUTY_NAMES[duty], holder(duty, written)),
            )
            .join("\n"),
        ),
        ...picks,
      ],
    }),
    live && told
      ? dutyPicture(context.core, game, told, held.get(told))
      : undefined,
  );
}

export const openDuties =
  (focus?: Duty): TeamHandler =>
  (context) => {
    const checked = allowed(context, context.target.subject);
    if ("error" in checked) return checked.error;
    return show(context, dutiesView(context, checked.game, { focus }));
  };

/** `tm:game:<g>:duty` picks another duty; `set-duty:<duty>` gives it to the picked player or leaves it open, refused when it changed since shown. */
export const DUTY_HANDLERS: Partial<Record<string, TeamHandler>> = {
  duty: (context) => {
    const chosen = picked(context);
    return openDuties(isDuty(chosen) ? chosen : undefined)(context);
  },
  "set-duty": (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const checked = allowed(context, context.target.subject);
        if ("error" in checked) return checked.error;
        const { game, seat } = checked;
        const duty = context.target.arg ?? "";
        if (!isDuty(duty)) return show(context, dutiesView(context, game));
        const value = picked(context);
        try {
          applyDutyPick(
            context.core.storage.sql,
            seat.who,
            game.id,
            duty,
            value,
            nowSeconds(),
          );
        } catch (error) {
          if (!(error instanceof InputError)) throw error;
          return show(
            context,
            dutiesView(context, game, {
              focus: duty,
              done: error.message,
              mark: "denied",
            }),
          );
        }
        return show(
          context,
          dutiesView(context, game, {
            done: value.startsWith("open.")
              ? dutyWords.left(DUTY_NAMES[duty])
              : dutyWords.set(DUTY_NAMES[duty]),
          }),
        );
      },
    ),
};
