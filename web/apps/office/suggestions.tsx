import { useEffect, useRef, useState } from "react";
import { Crest, emojiCrest } from "../../brand";
import type { Teams } from "../../client";
import {
  AcceptDialog,
  reasons,
  type Suggestion,
  suggestionsOf,
  suggestionText,
  useLinkAction,
} from "../../team-links";
import { Button, Empty, StatusBadge } from "../../ui";
import { OfficePane } from "./parts/office-pane";

/** One call saves this many. */
const MOST = 100;
const keyOf = (item: Suggestion) =>
  [item.kind, item.teamId, item.targetRef].join(" ");

/** Every role and channel that looks like a team's own, each to link or to dismiss. */
export function Suggestions({
  data,
  accepting,
  acceptEach,
  onClose,
}: {
  data: Teams;
  accepting: boolean;
  acceptEach(
    items: Suggestion[],
    text: (item: Suggestion) => string,
  ): Promise<void>;
  onClose(): void;
}) {
  const { act, busy } = useLinkAction(data);
  const [asked, setAsked] = useState<Suggestion | "all">();
  const items = suggestionsOf(data);
  const strong = items.filter((item) => item.strong).slice(0, MOST);
  const waiting = busy || accepting;
  // An answered row leaves with the focus: the row that takes its place has it next.
  const body = useRef<HTMLDivElement>(null);
  const answered = useRef<{ at: number; count: number }>(undefined);
  const linked = useRef(false);
  const count = items.length;
  useEffect(() => {
    const from = answered.current;
    if (!from || waiting || asked) return;
    if (from.count !== count) answered.current = undefined;
    // Safari leaves a pressed button without the focus: the pane around the list holds it.
    const held = document.activeElement;
    if (held && !held.contains(body.current)) return;
    const rows = body.current?.querySelectorAll<HTMLElement>("li");
    const next =
      rows?.[Math.min(from.at, rows.length - 1)]?.querySelector("button") ??
      body.current
        ?.closest(".shell-side, [role=dialog], dialog")
        ?.querySelector<HTMLElement>("h2[tabindex], [aria-label=Close]");
    next?.focus({ preventScroll: true });
  }, [count, waiting, asked]);
  const text = (item: Suggestion) => suggestionText(data, item);
  return (
    <OfficePane
      title="Suggestions"
      onClose={onClose}
      busy={waiting}
      footer={
        strong.length > 1 && (
          <Button
            variant="primary"
            disabled={waiting}
            onClick={() => setAsked("all")}
          >
            {strong.length === count ? "Link all" : "Link"} {strong.length}
          </Button>
        )
      }
    >
      <div ref={body}>
        {count === 0 && <Empty>No suggestions</Empty>}
        {count > 0 && (
          <ul
            className="office-pane__rows office-teams__suggestions"
            aria-label="Suggestions"
          >
            {items.slice(0, MOST).map((item, at) => {
              const team = data.teams.find((one) => one.id === item.teamId);
              const channel =
                item.kind === "team-channel"
                  ? data.channels?.find((one) => one.id === item.targetRef)
                  : undefined;
              return (
                <li key={keyOf(item)}>
                  {team && (
                    <Crest team={emojiCrest(team)} size={22} decorative />
                  )}
                  <span className="office-pane__who">
                    <b>
                      {text(item)}
                      {channel && channel.state !== "ok" && (
                        <>
                          {" "}
                          <StatusBadge status={channel.state} />
                        </>
                      )}
                    </b>
                    <small>
                      {[team?.name, reasons(item.evidence)]
                        .filter(Boolean)
                        .join(". ")}
                    </small>
                  </span>
                  <span className="office-teams__answer">
                    <Button
                      variant="quiet"
                      disabled={waiting}
                      aria-label={`Dismiss ${text(item)}`}
                      onClick={() => {
                        answered.current = { at, count };
                        void act(
                          {
                            action: "team-suggestion-dismiss",
                            kind: item.kind,
                            teamId: item.teamId,
                            targetRef: item.targetRef,
                          },
                          "Suggestion dismissed.",
                        ).then((done) => {
                          if (!done) answered.current = undefined;
                        });
                      }}
                    >
                      Dismiss
                    </Button>
                    <Button
                      disabled={waiting}
                      aria-label={`Link ${text(item)}`}
                      onClick={() => {
                        answered.current = { at, count };
                        linked.current = false;
                        setAsked(item);
                      }}
                    >
                      Link
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {count > MOST && <p>{count - MOST} more</p>}
      </div>
      {asked && (
        <AcceptDialog
          data={data}
          items={asked === "all" ? strong : [asked]}
          individual={
            asked === "all"
              ? undefined
              : {
                  name: text(asked),
                  busy: accepting,
                  save: async () => {
                    await acceptEach([asked], text);
                    linked.current = true;
                  },
                }
          }
          onClose={() => {
            if (!linked.current) answered.current = undefined;
            setAsked(undefined);
          }}
        />
      )}
    </OfficePane>
  );
}
