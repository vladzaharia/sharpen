import { TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { findWho } from "../../../../src/copy";
import { Task } from "../../../shell/side";
import { inPlace, LineupAlert } from "../alerts";
import { firstName } from "../day/words";
import type { ScreenProps } from "../frame";
import { BANNER_KINDS, bannerAlerts, type GameAlert } from "../lineup-model";
import type { Payload } from "../ops";
import { readDismissed, writeDismissed } from "./dismissed";

/** What came up since the lineup went out: said in one line over the benches, with the way to settle it. */
export function useTrouble(props: ScreenProps, goalOpen: boolean) {
  const { game, online, time } = props;
  const [dismissed, setDismissed] = useState(() => readDismissed(game));
  const rank = (alert: GameAlert) =>
    (BANNER_KINDS as readonly string[]).indexOf(alert.kind);
  const shown = bannerAlerts(game)
    .filter(({ id }) => inPlace(game, id) && !dismissed.has(id))
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
  return {
    goalie: shown.filter(({ kind }) => kind === "goalie-out"),
    // An open goal and the bar under it already say it. A goalie who dropped out can
    // still stand in net: then the strip is the only way to it.
    shown: shown.filter(({ kind }) => kind !== "goalie-out" || !goalOpen),
    canAct: online && time.lineupOpen,
    dismiss: (alert: GameAlert) => {
      const next = new Set(dismissed).add(alert.id);
      writeDismissed(game, next);
      setDismissed(next);
    },
  };
}
type Trouble = ReturnType<typeof useTrouble>;

export function AlertRows({
  props,
  trouble,
  alerts,
}: {
  props: ScreenProps;
  trouble: Trouble;
  alerts: GameAlert[];
}) {
  return alerts.length ? (
    <ul className="rally-board__alerts">
      {alerts.map((alert) => (
        <li key={alert.id}>
          <LineupAlert
            alert={alert}
            game={props.game}
            canAct={trouble.canAct}
            dealt={false}
            send={(payload) => props.send(payload)}
            onStep={props.onStep}
            onDismiss={() => trouble.dismiss(alert)}
          />
        </li>
      ))}
    </ul>
  ) : null;
}

type Way = { label: string; go: () => void; off?: boolean };
export function TroubleStrip({
  props,
  trouble,
  onGoalie,
}: {
  props: ScreenProps;
  trouble: Trouble;
  onGoalie: () => void;
}) {
  const { game } = props;
  const [all, setAll] = useState(false);
  const [alert] = trouble.shown;
  if (!alert) return null;
  const nameOf = (id?: string | null) =>
    firstName(game.people.find((person) => person.id === id)?.name ?? "");
  const who = nameOf(alert.personId) || "A player";
  const base = { gameId: game.id, alertId: alert.id } as const;
  const send = (payload: Payload) => () => void props.send(payload);
  const off = !trouble.canAct;
  const { suggest, claimedBy } = alert;
  const claim: Way[] = claimedBy
    ? []
    : [
        {
          label: "I’m on it",
          off,
          go: send({ action: "alert-claim", ...base }),
        },
      ];
  const by = claimedBy ? `, ${firstName(claimedBy)} is on it` : "";
  const many = trouble.shown.length > 1;
  const [text, ways]: [string, Way[]] = many
    ? [
        `${trouble.shown.length} to settle`,
        [{ label: "Review", go: () => setAll(true) }],
      ]
    : alert.kind === "late-out"
      ? [
          by ? `${who} out${by}` : `${who} out late`,
          [
            ...(suggest
              ? [
                  {
                    label: `Move ${nameOf(suggest.personId)} up`,
                    off,
                    go: send({
                      action: "alert-apply",
                      ...base,
                      slot: suggest.slot,
                      personId: suggest.personId,
                      revision: suggest.revision,
                    }),
                  },
                ]
              : []),
            ...claim,
          ],
        ]
      : alert.kind === "late-in"
        ? [
            `${who} can play${by}`,
            [
              {
                label: "Add as spare",
                off,
                go: send({ action: "alert-add-spare", ...base }),
              },
              {
                label: "Keep off",
                off,
                go: send({ action: "alert-keep-off", ...base }),
              },
            ],
          ]
        : alert.kind === "goalie-out"
          ? [
              `${who} out${by}`,
              [{ label: findWho("goalie", null), go: onGoalie }, ...claim],
            ]
          : alert.kind === "sheet-differs"
            ? [
                "League sheet differs",
                [{ label: "Review", go: () => props.onStep("after") }],
              ]
            : [
                `${game.answers.filter(({ status }) => status === "in").length} in, ${game.team?.minDressed ?? 0} needed${by}`,
                claim,
              ];
  return (
    <>
      <div
        className="rally-board__bench rally-board__trouble"
        data-night=""
        role="status"
      >
        <span className="rally-board__sign">
          <TriangleAlert aria-hidden />
        </span>
        <span>{text}</span>
        {ways.map((way) => (
          <button
            key={way.label}
            type="button"
            disabled={way.off}
            onClick={way.go}
          >
            {way.label}
          </button>
        ))}
        {!many && (
          <button
            type="button"
            className="rally-board__x"
            aria-label="Dismiss"
            onClick={() => trouble.dismiss(alert)}
          >
            <X aria-hidden />
          </button>
        )}
      </div>
      {all && (
        <Task title="To settle" paint="warning" onClose={() => setAll(false)}>
          <AlertRows props={props} trouble={trouble} alerts={trouble.shown} />
        </Task>
      )}
    </>
  );
}
