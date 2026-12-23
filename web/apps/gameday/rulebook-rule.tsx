import { ExternalLink, Info, Share2 } from "lucide-react";
import { type Ref, useEffect, useRef } from "react";
import { Poster } from "../../../packages/ui/src";
import { GAME_LEAGUE_DECIDES, RULES_EDITED } from "../../../src/copy";
import { useFrame } from "../../shell/frame";
import { useSharePage } from "../page-actions";
import type { Book, Rule } from "./rulebook-lists";
import { titleLines } from "./rulebook-words";

/** One rule: its name across the paint, its words large, and where it stands in the book. */
export function RulePage({ rule, data }: { rule: Rule; data: Book }) {
  const { pane } = useFrame();
  const sharing = useSharePage();
  const heading = useRef<HTMLDivElement>(null);
  const { key } = rule;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another rule is read from its name.
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [key]);
  const book = data.groups.find((one) => one.id === rule.rule_set_id);
  return (
    <div className="rally-rulebook__rule">
      <div ref={heading as Ref<HTMLDivElement>} tabIndex={-1}>
        <Poster
          as="h2"
          lede={book?.title}
          lines={titleLines(rule.title, pane ? 17 : 13)}
          cap={pane ? 0.18 : 0.17}
        />
      </div>
      <p className="rally-rulebook__text">{rule.body}</p>
      {rule.league_decides === 1 && (
        <p className="rally-rulebook__decides">
          <Info aria-hidden />
          {GAME_LEAGUE_DECIDES}
        </p>
      )}
      {rule.related?.map((link) => (
        <a
          key={`${link.label}-${link.title}`}
          className="rally-rulebook__other"
          href={link.url}
          target="_blank"
          rel="noreferrer"
        >
          <span>
            {link.label}: {link.title}
          </span>
          <ExternalLink aria-hidden />
        </a>
      ))}
      <div className="rally-rulebook__foot">
        <p>
          {[book?.title, rule.citation].filter(Boolean).join(", ")}
          {rule.edited && ` (${RULES_EDITED.toLowerCase()})`}
        </p>
        <div>
          <a href={rule.url} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden />
            Page {rule.page}
          </a>
          {sharing && (
            <button type="button" onClick={sharing.share}>
              <Share2 aria-hidden />
              Share rule
            </button>
          )}
        </div>
      </div>
      {sharing?.dialog}
    </div>
  );
}
