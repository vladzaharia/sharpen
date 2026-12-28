import { useLayoutEffect, useRef, useState } from "react";
import { range as stretch } from "../../../src/core/game-clock";
import { fixtureKey, gameKey, replyKey } from "../../../src/mobile/model";
import { checkRange, clashes, planned } from "../../../src/mobile/planner";
import { ConfirmDialog, toast } from "../../ui";
import type { PlayerGameRow } from "../player/api";
import { usePhone } from "./context";
import { dateLabel } from "./timeline";

type Send = (fixture?: string) => Promise<void>;
type Warning = {
  title: string;
  trip?: { game: string; times: string };
  send: Send;
  fixture: string;
};

/** Home, the calendar, game details, and notification replies use the same
 * last check. Do not send the answer or any calendar information while asking. */
export function useTripCheck(row: PlayerGameRow) {
  const phone = usePhone();
  const [warning, show] = useState<Warning>();
  const [checking, setChecking] = useState(false);
  const active = useRef<symbol | null>(null);
  const latest = useRef(phone);
  useLayoutEffect(() => {
    latest.current = phone;
  }, [phone]);
  const identity = phone?.native
    ? replyKey(phone.agenda?.scope ?? "", row)
    : null;
  useLayoutEffect(() => {
    if (!identity) return;
    setChecking(false);
    show(undefined);
    return () => {
      active.current = null;
    };
  }, [identity]);

  const check = async (send: Send) => {
    if (!phone?.native) return send();
    if (active.current) return;
    const { snapshot, agenda, settings } = phone;
    const candidate = (p: {
      id: string;
      cancelled: boolean;
      start: number;
      end: number;
    }) =>
      p.id === gameKey(row.id) &&
      !p.cancelled &&
      p.start === row.startsAt * 1000 &&
      p.end === row.endsAt * 1000;
    let plan = snapshot?.plans.find(candidate);
    // An Out game isn't in Calendar. Calculate this potential trip locally
    // without syncing it or turning on reminders before the player replies.
    if (!plan && agenda?.entries.some((e) => e.declined && candidate(e.plan))) {
      plan = planned(
        {
          ...agenda,
          entries: agenda.entries.map((e) =>
            candidate(e.plan) ? { ...e, declined: false } : e,
          ),
        },
        settings,
      ).plans.find(candidate);
    }
    const range = plan && agenda && checkRange(plan, agenda.entries);
    const fixture = fixtureKey(row);
    let title: string | undefined;
    if (range && snapshot && clashes(range, snapshot.plans)) {
      title = "Another hockey trip overlaps this one";
    } else if (settings.check) {
      if (
        !range ||
        !snapshot ||
        phone.failed ||
        phone.checkedAt !== snapshot.at ||
        !phone.supports("conflicts")
      ) {
        title = "Couldn’t check your calendars";
      } else {
        const attempt = Symbol();
        active.current = attempt;
        setChecking(true);
        const result = await phone.request("conflicts", {
          enabled: false,
          ranges: [range],
        });
        if (active.current !== attempt) return;
        active.current = null;
        setChecking(false);
        // A fresh assignment or allowance can change the travel window without
        // moving puck drop. A result for the old trip cannot clear the new one.
        if (latest.current?.snapshot !== snapshot || latest.current.failed) {
          toast("Trip changed. Review the game again.", "neutral");
          return;
        }
        if (!result.ok || !result.busy) title = "Couldn’t check your calendars";
        else if (result.busy.includes(range.id))
          title = "Your calendar is busy during this trip";
      }
    }
    if (!title) return send(fixture);
    const trip =
      plan && range
        ? {
            game: plan.title,
            times: `${dateLabel(plan)}, ${stretch(range.start / 1000, range.end / 1000, plan.zone)}`,
          }
        : undefined;
    show({ title, trip, send, fixture });
  };
  const dialog = warning ? (
    <ConfirmDialog
      title={warning.title}
      confirm="Reply In"
      onClose={() => show(undefined)}
      onConfirm={() => {
        show(undefined);
        void warning.send(warning.fixture);
      }}
    >
      {warning.trip && (
        <div>
          {warning.trip.game}
          <br />
          {warning.trip.times}
        </div>
      )}
    </ConfirmDialog>
  ) : null;
  return { check, checking, dialog };
}
