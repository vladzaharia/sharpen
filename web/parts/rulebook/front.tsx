import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Clock, Net, Poster, Sweater } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { ruleKey } from "../../../src/mobile/model";
import type { RuleFacts } from "../../../src/team/rules/facts";
import { RULE_TOPICS } from "../../../src/team/rules/seed/types";
import { clock, type Fact } from "./facts";
import { useRuleTo } from "./lists";
import { jerseysOf } from "./play";

/** The seconds left on the arena clock while it is seen. */
function useCountdown(from: number, runs: boolean) {
  const node = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(from);
  useEffect(() => {
    const seen = node.current;
    if (
      !runs ||
      !seen ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const sight = new IntersectionObserver(([entry]) => {
      clearInterval(timer);
      if (entry?.isIntersecting)
        timer = setInterval(
          () => setLeft((now) => (now > 0 ? now - 1 : from)),
          1000,
        );
    });
    sight.observe(seen);
    return () => {
      clearInterval(timer);
      sight.disconnect();
    };
  }, [from, runs]);
  return [node, left] as const;
}

const Puck = ({ lit, number }: { lit?: boolean; number: number }) => (
  <svg viewBox="0 0 100 64" aria-hidden="true" data-lit={lit || undefined}>
    <path d="M2 25V39A48 23 0 0 0 98 39V25Z" data-side />
    <path
      d="M8 38v11M17 44v11M28 48v12M39 50v12M50 51v12M61 50v12M72 48v12M83 44v11M92 38v11"
      data-grip
    />
    <ellipse cx="50" cy="25" rx="48" ry="23" data-top />
    <text transform="translate(50 25) scale(1.35 1)">{number}</text>
  </svg>
);

/** What a fact is about, on its ice. The words beside it say it, so nothing here is read out. */
export function Scene({
  fact,
  facts,
  small = false,
}: {
  fact: Pick<Fact<unknown>, "scene" | "count">;
  facts: RuleFacts | null | undefined;
  /** In the strip: the thing alone. */
  small?: boolean;
}) {
  const { scene, count } = fact;
  const { us } = jerseysOf(facts);
  const [box, left] = useCountdown(count, scene === "box" && !small);
  return (
    <div
      ref={box}
      className="parts-front__scene"
      data-scene={scene}
      data-small={small || undefined}
      aria-hidden
      inert
    >
      {scene === "box" && (
        <>
          {!small && (
            <span className="parts-front__seat">
              <Sweater number="8" colors={us} />
            </span>
          )}
          {!small && <span className="parts-front__glass" />}
          <span className="parts-front__board">
            <Clock time={clock(left)} unlit />
          </span>
        </>
      )}
      {(scene === "pucks" || scene === "games") && (
        <span
          className="parts-front__pucks"
          style={{
            ["--many" as string]: scene === "pucks" ? count : count / 2,
          }}
        >
          {small ? (
            <Puck number={count} lit />
          ) : (
            Array.from({ length: count }, (_, at) => (
              <Puck
                // biome-ignore lint/suspicious/noArrayIndexKey: a puck is its place in the row.
                key={at}
                number={at + 1}
                lit={at + 1 === count}
              />
            ))
          )}
        </span>
      )}
      {scene === "net" &&
        (small ? (
          <Sweater number="30" colors={us} />
        ) : (
          <Net>
            <Sweater number="30" colors={us} />
          </Net>
        ))}
      {scene === "bench" && (
        <span className="parts-front__bench">
          {small ? (
            <Sweater number={String(count)} colors={us} />
          ) : (
            Array.from({ length: count }, (_, at) => (
              <Sweater
                // biome-ignore lint/suspicious/noArrayIndexKey: a jersey is its place in the row.
                key={at}
                number={String(at + 1)}
                colors={us}
              />
            ))
          )}
        </span>
      )}
    </div>
  );
}

/** One fact of the book: what it is about on the ice, and what it comes down to. */
export function FactPage({
  fact,
  facts,
}: {
  fact: Fact;
  facts: RuleFacts | null | undefined;
}) {
  const to = useRuleTo();
  return (
    <>
      <Scene key={`scene ${fact.name}`} fact={fact} facts={facts} />
      <div className="parts-front__words" key={fact.name}>
        <Poster as="h2" lede={fact.over} lines={fact.lines} cap={0.135} />
        {fact.fine && <p className="parts-front__fine">{fact.fine}</p>}
        <Link
          {...to(fact.rule)}
          data-rule={ruleKey(fact.rule)}
          className={buttonClass({ variant: "primary", size: "big" })}
        >
          Read the rule
        </Link>
      </div>
    </>
  );
}

/** The facts to choose from, each with its own picture. */
export function FactStrip({
  all,
  at,
  go,
  facts,
}: {
  all: Fact[];
  at: number;
  go: (at: number) => void;
  facts: RuleFacts | null | undefined;
}) {
  const rail = useRef<HTMLDivElement>(null);
  if (all.length < 2) return null;
  const pick = (next: number) => {
    go(next);
    const tile = rail.current?.children[next];
    if (tile instanceof HTMLElement && rail.current)
      rail.current.scrollTo({
        left:
          tile.offsetLeft - (rail.current.clientWidth - tile.offsetWidth) / 2,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
  };
  return (
    <div className="parts-front__strip">
      {/* biome-ignore lint/a11y/useSemanticElements: these are buttons to choose with, not fields of a form. */}
      <div ref={rail} role="group" aria-label="Facts">
        {all.map((fact, index) => (
          <button
            key={fact.name}
            type="button"
            aria-pressed={index === at}
            onClick={() => pick(index)}
          >
            <Scene fact={fact} facts={facts} small />
            <span>{fact.name}</span>
          </button>
        ))}
      </div>
      <div className="parts-front__step">
        <button
          type="button"
          aria-label="Previous"
          disabled={at === 0}
          onClick={() => pick(at - 1)}
        >
          <ChevronLeft aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Next"
          disabled={at === all.length - 1}
          onClick={() => pick(at + 1)}
        >
          <ChevronRight aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** The places of the facts while the book is on its way. */
export const Waiting = () => (
  <div className="parts-front__strip" aria-hidden>
    <div data-waiting>
      <span />
      <span />
      <span />
      <span />
    </div>
  </div>
);

/** The rows of the topics, not read yet. */
export const WaitingTopics = () => (
  <div aria-hidden>
    <h2 className="parts-rulebook__head">Topics</h2>
    <ul className="parts-rulebook__ghosts">
      {RULE_TOPICS.map((topic) => (
        <li key={topic} />
      ))}
    </ul>
  </div>
);
