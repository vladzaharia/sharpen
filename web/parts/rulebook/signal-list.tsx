import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Group, Poster } from "../../../packages/ui/src";
import { HIDE_NAMES, SHOW_NAME, SIGNALS_TITLE } from "../../../src/copy";
import { ruleKey } from "../../../src/mobile/model";
import { type Rule, useRuleTo } from "./lists";
import { RefSignal } from "./signal";
import {
  SIGNAL_GROUPS,
  SIGNALS,
  type SignalName,
  signalName,
  signalRule,
} from "./signals";

/** Whether the names are hidden is this device's own, never the server's. */
const HIDDEN = "rulebook-hide-names";
const stored = () => {
  try {
    return localStorage.getItem(HIDDEN) === "1";
  } catch {
    return false;
  }
};

/** The signals whose names hold what was typed. */
export const signalsNamed = (query: string) => {
  const typed = query.trim().toLowerCase();
  return typed
    ? SIGNAL_GROUPS.flatMap(([, all]) => all).filter((name) =>
        signalName(name).toLowerCase().includes(typed),
      )
    : [];
};

/** The heading of the Signals page, with the switch that hides the names. */
export function SignalsHead({
  hidden,
  toggle,
}: {
  hidden: boolean;
  toggle: () => void;
}) {
  return (
    <div className="parts-signals__head">
      <Poster as="h2" lines={[SIGNALS_TITLE]} cap={0.1} width={0.94} />
      <button type="button" aria-pressed={hidden} onClick={toggle}>
        {HIDE_NAMES}
      </button>
    </div>
  );
}

export function useHiddenNames() {
  const [hidden, setHidden] = useState(stored);
  return {
    hidden,
    toggle: () => {
      setHidden(!hidden);
      try {
        localStorage.setItem(HIDDEN, hidden ? "0" : "1");
      } catch {
        // A browser that keeps nothing still hides them while the page is open.
      }
    },
  };
}

/** All the signals in their groups, or the ones a search found. */
export function SignalList({
  rules,
  hidden,
  only,
}: {
  rules: Rule[];
  hidden?: boolean;
  only?: SignalName[];
}) {
  const groups: [string, SignalName[]][] = only
    ? [[SIGNALS_TITLE, only]]
    : SIGNAL_GROUPS;
  return (
    <div className="parts-signals__groups">
      {groups.map(([group, all]) => (
        <Group key={group} name={group} fact={all.length}>
          {/* Hidden again, every name that was asked for goes too. */}
          <ul className="parts-signals__list" key={String(hidden)}>
            {all.map((name) => (
              <Row
                key={name}
                name={name}
                hidden={hidden}
                rule={rules.find(
                  (rule) =>
                    rule.group === "usah" && rule.key === signalRule(name),
                )}
              />
            ))}
          </ul>
        </Group>
      ))}
    </div>
  );
}

function Row({
  name,
  rule,
  hidden,
}: {
  name: SignalName;
  rule?: Rule;
  hidden?: boolean;
}) {
  const to = useRuleTo();
  const [turn, setTurn] = useState(0);
  const [shown, setShown] = useState(false);
  const words = useRef<HTMLAnchorElement>(null);
  const press = () => setTurn((was) => was + 1);
  const text = (
    <>
      <b>{signalName(name)}</b>
      <small>{SIGNALS[name].say}</small>
    </>
  );
  return (
    <li data-hidden={(hidden && !shown) || undefined}>
      <button
        type="button"
        className="parts-signals__pic"
        onClick={press}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") press();
        }}
      >
        <RefSignal name={name} turn={turn} />
      </button>
      {rule ? (
        <Link
          className="parts-signals__words"
          ref={words}
          {...to(rule)}
          data-rule={ruleKey(rule)}
        >
          {text}
        </Link>
      ) : (
        <span className="parts-signals__words">{text}</span>
      )}
      {hidden && !shown && (
        <button
          type="button"
          className="parts-signals__ask button button--secondary"
          onClick={() => {
            setShown(true);
            requestAnimationFrame(() => words.current?.focus());
          }}
        >
          {SHOW_NAME}
        </button>
      )}
    </li>
  );
}
