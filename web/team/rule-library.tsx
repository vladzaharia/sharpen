import type { ReactNode } from "react";
import { ruleTopicName } from "../../src/copy";
import { groupRules, type RuleGroup } from "../../src/team/rules/catalogue";
import type { RuleTopic } from "../../src/team/rules/seed/types";
import "./rule-library.css";

/** Books share a federation heading. A player can open one topic or see every search result. */
export function RuleLibrary<
  T extends {
    key: string;
    rule_set_id: string;
    topic: RuleTopic;
    overriddenBy?: { title: string; url: string };
  },
>({
  groups,
  entries,
  expanded = false,
  renderRule,
}: {
  groups: readonly RuleGroup[];
  entries: readonly T[];
  expanded?: boolean;
  renderRule: (entry: T) => ReactNode;
}) {
  return (
    <div className="rule-library">
      {groupRules(groups, entries).map(({ federation, books }) => (
        <section key={federation}>
          <h2>{federation}</h2>
          {books.map(({ book, topics }) => (
            <section className="rule-book" key={book.id}>
              <h3>
                <a href={book.url} target="_blank" rel="noreferrer">
                  {book.title}
                </a>
              </h3>
              {topics.map(({ topic, entries: rows }, index) => (
                <details
                  className="rule-topic"
                  key={`${topic}-${expanded}`}
                  open={expanded || index === 0}
                >
                  <summary>
                    {ruleTopicName(topic)} <span>{rows.length}</span>
                  </summary>
                  <ul>
                    {rows.map((entry) => (
                      <li key={entry.key}>
                        {renderRule(entry)}
                        {entry.overriddenBy && (
                          <p className="rule-local">
                            League rule ·{" "}
                            <a
                              href={entry.overriddenBy.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {entry.overriddenBy.title}
                            </a>
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </section>
          ))}
        </section>
      ))}
    </div>
  );
}
