import { Link, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { encode } from "uqr";
import {
  CopyButton,
  Progress,
  QRCode,
  Segmented,
} from "../../../packages/ui/src";
import {
  DUTY_NAMES,
  dutyHeading,
  jerseyColor,
  jerseyName,
  lockerRoomName,
} from "../../../src/copy";
import {
  KIT_SHEET,
  kitLink,
  kitLabels as labels,
  type KitKind as Tag,
} from "../../../src/core/kit-tags";
import { publicUrl } from "../../../src/hosts";
import { type Agenda, deviceKey, type Plan } from "../../../src/mobile/model";
import { nextPlan } from "../../../src/mobile/planner";
import { playerPaths } from "../../routes";
import {
  Button,
  Checkbox,
  Empty,
  Failure,
  Fieldset,
  Notice,
  Pending,
  toast,
} from "../../ui";
import {
  usePageChange,
  usePageDefaults,
  usePageDetail,
} from "../../use-page-search";
import { usePhone } from "./context";
import styles from "./device.css?url";
import { clock, PlanPicker } from "./timeline";

export function Tags() {
  const detail = usePageDetail("preference");
  const kind = detail.value === "kit.rink" ? "rink" : "bag";
  const link = kitLink(kind, location.origin);
  return (
    <div className="trip-stack">
      <Segmented
        className="trip-periods"
        label="Tag"
        hideLabel
        value={kind}
        onValueChange={(v) => detail.open(v === "rink" ? "kit.rink" : "kit")}
        options={Object.entries(labels).map(([value, label]) => ({
          value,
          label,
        }))}
      />
      <figure className="trip-tag">
        <QRCode
          label={labels[kind]}
          size={216}
          matrix={encode(link, { border: 0, ecc: "M" }).data}
        />
        <div className="trip-actions">
          <CopyButton text={link}>Copy NFC link</CopyButton>
          <a
            className="button button--secondary"
            href={publicUrl(KIT_SHEET, location.origin)}
          >
            Printable tags
          </a>
        </div>
      </figure>
      <Link
        className="button button--primary"
        to={playerPaths.schedule}
        search={{ kit: kind }}
      >
        {kind === "bag" ? "Open checklist" : "View rink details"}
      </Link>
    </div>
  );
}

function kitItems(plan: Plan, agenda: Agenda) {
  const entry = agenda.entries.find((e) => e.plan.id === plan.id);
  const booking = agenda.entries.find(
    (e) =>
      e.gameId === entry?.gameId &&
      !!e.gameId &&
      e.plan.kind === "sharpening" &&
      e.plan.confirmed &&
      !e.plan.cancelled,
  );
  const goalie = entry?.role === "goalie";
  return [
    ...new Set([
      plan.jersey ? jerseyName(plan.jersey) : "Jersey",
      goalie ? "Mask and throat guard" : "Helmet and gloves",
      goalie ? "Pads, blocker and catcher" : "Shoulder, elbow and shin pads",
      "Pants, socks and protection",
      goalie ? "Goalie skates" : "Skates",
      goalie ? "Goalie sticks" : "Sticks",
      "Water and tape",
      ...(plan.duties ?? []),
      ...(booking
        ? [`Drop off skates · ${clock(plan, booking.plan.start)}`]
        : []),
    ]),
  ];
}

// Store only opaque item keys. A new fixture, jersey or duty gets an unchecked box.
function readPacked(key: string, now: number): Record<string, number> {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "{}");
    return Object.fromEntries(
      Object.entries(data).filter(
        ([id, end]) =>
          /^[a-f0-9]{32}$/.test(id) && typeof end === "number" && end > now,
      ),
    ) as Record<string, number>;
  } catch {
    return {};
  }
}

function Checklist({ plan, agenda }: { plan: Plan; agenda: Agenda }) {
  const key = `packed.1.${agenda.scope}`;
  const items = kitItems(plan, agenda);
  const gameId = agenda.entries.find((e) => e.plan.id === plan.id)?.gameId;
  const [packed, update] = useState(() => readPacked(key, agenda.at));
  const checklist = items.map((label) => {
    // A handoff back to the same player is a new job. Keep the original
    // packing check for an uninterrupted assignment across upgrades.
    const task = plan.duties?.indexOf(label) ?? -1;
    const assignment = plan.dutyIds?.[task];
    const duty =
      assignment &&
      (Object.entries(DUTY_NAMES).find(([, name]) => name === label)?.[0] ??
        label);
    // Changing the jersey wording must not clear an existing check.
    const savedLabel =
      plan.jersey && label === jerseyName(plan.jersey)
        ? `Jersey · ${plan.jersey}`
        : label;
    const id =
      assignment &&
      duty &&
      gameId &&
      assignment !== deviceKey(agenda.scope, gameId, duty)
        ? deviceKey(plan.id, plan.start, label, assignment)
        : deviceKey(plan.id, plan.start, savedLabel);
    return { label, id };
  });
  const count = checklist.filter(({ id }) => packed[id]).length;
  return (
    <Fieldset label="Equipment" hideLabel className="trip-checklist">
      <Progress
        label="Packed"
        value={count}
        max={checklist.length}
        valueText={`${count} of ${checklist.length}`}
      />
      {checklist.map(({ label, id }) => (
        <Checkbox
          key={id}
          label={label}
          checked={!!packed[id]}
          onCheckedChange={(checked) => {
            const current = readPacked(key, agenda.at);
            if (checked) current[id] = plan.end;
            else delete current[id];
            try {
              localStorage.setItem(key, JSON.stringify(current));
              update(current);
            } catch {
              toast("Couldn’t save your checklist.", "error");
            }
          }}
        />
      ))}
    </Fieldset>
  );
}

export function Kit({ kind }: { kind: Tag }) {
  const phone = usePhone();
  const { trip } = useSearch({ strict: false });
  const change = usePageChange();
  const next =
    trip === undefined && phone?.snapshot && phone.agenda && !phone.failed
      ? nextPlan(phone.snapshot, phone.snapshot.at)
      : undefined;
  // A printed tag stays reusable. Once opened, Back and Share refer to
  // the game the reader actually saw.
  usePageDefaults({ trip: next?.id });
  if (!phone) return <Empty>Open your team to see your next game.</Empty>;
  const { agenda, snapshot, failed } = phone;
  if (failed)
    return (
      <Failure
        error={new Error("Couldn’t load your games.")}
        retry={phone.refresh}
      />
    );
  if (!agenda || !snapshot) return <Pending />;
  const games = snapshot.plans.filter(
    (p) =>
      (p.kind === "game" || p.kind === "practice") &&
      !p.cancelled &&
      p.end > snapshot.at,
  );
  // A game-specific shortcut must never open the kit for another game.
  const game = trip === undefined ? next : games.find((p) => p.id === trip);
  const id = game && agenda.entries.find((e) => e.plan.id === game.id)?.gameId;
  if (!games.length)
    return (
      <Empty
        action={
          <Link
            className="button"
            to={playerPaths.schedule}
            search={{ guild: agenda.guild }}
          >
            Calendar
          </Link>
        }
      >
        No upcoming games or practices.
      </Empty>
    );
  return (
    <div className="trip-stack trip-kit">
      <link rel="stylesheet" href={styles} precedence="trip" />
      <PlanPicker
        label="Game or practice"
        plan={game}
        options={games}
        select={(id) => change({ trip: id })}
      />
      {game && id ? (
        <>
          {!game.confirmed && <Notice>Place unconfirmed.</Notice>}
          {kind === "bag" ? (
            <Checklist key={game.id} plan={game} agenda={agenda} />
          ) : (
            <dl className="trip-timeline">
              {game.room && (
                <>
                  <dt>Locker room</dt>
                  <dd>
                    {lockerRoomName(game.room).replace(
                      /^(?:locker )?room\s+(?=\S)/i,
                      "",
                    )}
                  </dd>
                </>
              )}
              {game.jersey && (
                <>
                  <dt>Jersey</dt>
                  <dd>{jerseyColor(game.jersey)}</dd>
                </>
              )}
              {game.spot && (
                <>
                  <dt>Assignment</dt>
                  <dd>{game.spot}</dd>
                </>
              )}
              {game.dress !== undefined && (
                <>
                  <dt>Dressed by</dt>
                  <dd>{clock(game, game.dress)}</dd>
                </>
              )}
              {!!game.duties?.length && (
                <>
                  <dt>{dutyHeading(game.duties.length)}</dt>
                  <dd>{game.duties.join(" · ")}</dd>
                </>
              )}
            </dl>
          )}
          <div className="trip-actions">
            <Link
              className="button button--primary"
              to={playerPaths.game}
              params={{ gameId: id }}
              search={{ guild: agenda.guild }}
            >
              Open game
            </Link>
            {game.place && phone.supports("directions") && (
              <Button
                onClick={() =>
                  void phone
                    .request("directions", { plan: game.id })
                    .then((reply) => {
                      if (!reply.ok)
                        toast("Couldn’t open directions.", "error");
                    })
                }
              >
                Directions
              </Button>
            )}
            <Link
              className="button"
              to={playerPaths.schedule}
              search={{
                guild: agenda.guild,
                kit: kind === "bag" ? "rink" : "bag",
                trip: game.id,
              }}
            >
              {kind === "bag" ? labels.rink : labels.bag}
            </Link>
          </div>
        </>
      ) : (
        <Empty>That game changed. Choose another.</Empty>
      )}
    </div>
  );
}
