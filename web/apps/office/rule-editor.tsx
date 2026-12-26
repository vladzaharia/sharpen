import { ChevronRight, CircleAlert, ExternalLink } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Field,
  Form,
  TextField,
  toast,
} from "../../../packages/ui/src";
import {
  GAME_LEAGUE_DECIDES,
  RULES_EDIT,
  RULES_EDITED,
  RULES_FIELD_CITATION,
  RULES_FIELD_PAGE,
  RULES_FIELD_TEXT,
  RULES_FIELD_TITLE,
  RULES_RESTORE,
  RULES_RESTORED,
  RULES_SAVE,
  RULES_SAVED,
} from "../../../src/copy";
import type { RuleView } from "../../../src/team/rules/store";
import { ApiError } from "../../client";
import { Task } from "../../shell/side";
import type { useScheduleWrite } from "../../team/schedule";
import {
  kept,
  RULE_LIMITS,
  type RuleWords,
  ruleFaults,
  sameWords,
  slotOf,
  wordsOf,
} from "./rule-words";

const conflicts = (error: unknown) =>
  error instanceof ApiError && /changed\. Reload/.test(error.message);

/** One rule of a draft, beside the table. */
export function RuleEditor({
  rule,
  write,
  refresh,
  onClose,
  onUndo,
}: {
  rule: RuleView;
  write: ReturnType<typeof useScheduleWrite>;
  /** Reads this rule again. */
  refresh(): Promise<RuleView | undefined>;
  onClose(): void;
  /** Opens this rule again, with what was typed in it. */
  onUndo(): void;
}) {
  const form = useId();
  const slot = slotOf(rule);
  const [start] = useState(() => kept.get(slot));
  const [words, setWords] = useState(start?.words ?? wordsOf(rule));
  const [version, setVersion] = useState(start?.version ?? rule.version);
  const [mine, setMine] = useState(start?.mine);
  const [asked, setAsked] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [reading, setReading] = useState(false);
  const change = (next: RuleWords, other = mine) => {
    setWords(next);
    if (!other && sameWords(next, wordsOf(rule))) kept.delete(slot);
    else kept.set(slot, { words: next, version, mine: other });
    if (write.error && !conflicts(write.error)) write.reset();
  };
  const faults = asked ? ruleFaults(words) : {};
  const refused = (field: string) =>
    write.error instanceof ApiError && write.error.field === field
      ? write.error.message
      : undefined;
  const stale = version !== rule.version || conflicts(write.error);
  const named =
    write.error instanceof ApiError &&
    ["title", "body", "citation", "page"].includes(write.error.field ?? "");
  const trouble = stale
    ? "This rule changed"
    : write.error && !named && !restoring
      ? write.error.message
      : undefined;
  const leave = () => {
    const words = kept.get(slot);
    write.reset();
    onClose();
    if (words)
      toast("Not saved", "neutral", {
        scope: slot,
        undo: () => {
          kept.set(slot, words);
          onUndo();
        },
      });
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (stale || write.isPending) return;
    setAsked(true);
    const [first] = Object.keys(ruleFaults(words));
    if (first) {
      const control = event.currentTarget.elements.namedItem(first);
      if (control instanceof HTMLElement) control.focus();
      return;
    }
    write.mutate(
      {
        action: "rule-entry-save",
        setId: rule.rule_set_id,
        key: rule.key,
        title: words.title.trim(),
        body: words.body.trim(),
        citation: words.citation.trim(),
        page: Number(words.page),
        leagueDecides: words.decides,
        expectedVersion: version,
      },
      {
        onSuccess: () => {
          kept.delete(slot);
          toast(RULES_SAVED);
          onClose();
        },
      },
    );
  };
  const restore = () =>
    write.mutate(
      {
        action: "rule-entry-restore",
        setId: rule.rule_set_id,
        key: rule.key,
        expectedVersion: version,
      },
      {
        onSuccess: () => {
          kept.delete(slot);
          toast(RULES_RESTORED);
          onClose();
        },
        onError: (error) => {
          if (conflicts(error)) setRestoring(false);
        },
      },
    );
  /** Their words come into the form. What was typed stands over them, one press away. */
  const reload = async () => {
    setReading(true);
    const next = await refresh();
    setReading(false);
    if (!next) return;
    write.reset();
    if (next.version === version) return;
    const theirs = wordsOf(next);
    const typed = kept.get(slot)?.words;
    if (typed && !sameWords(typed, theirs)) {
      setMine(typed);
      kept.set(slot, { words: theirs, version: next.version, mine: typed });
    } else kept.delete(slot);
    setWords(theirs);
    setVersion(next.version);
    setAsked(false);
  };
  const count = (field: "title" | "body") => {
    const length = words[field].trim().length;
    return (
      <small
        className="office-rule-editor__count"
        data-over={length > RULE_LIMITS[field] || undefined}
        aria-hidden="true"
      >
        {length} of {RULE_LIMITS[field]}
      </small>
    );
  };
  const busy = write.isPending;
  return (
    <>
      <Task
        links
        title={rule.title}
        onClose={leave}
        busy={busy}
        className="office-rule-editor"
        footer={
          <div className="office-rule-editor__foot">
            {trouble && (
              <p className="office-rule-editor__trouble" role="alert">
                <CircleAlert size={18} aria-hidden />
                {trouble}
              </p>
            )}
            <Button
              disabled={busy}
              onClick={() => {
                leave();
                kept.delete(slot);
              }}
            >
              Cancel
            </Button>
            {stale ? (
              <Button
                variant="primary"
                disabled={reading}
                onClick={() => void reload()}
              >
                Refresh
              </Button>
            ) : (
              <Button
                variant="primary"
                type="submit"
                form={form}
                disabled={busy}
              >
                {trouble ? "Try again" : RULES_SAVE}
              </Button>
            )}
          </div>
        }
      >
        <Form id={form} className="office-rule-editor__form" onSubmit={save}>
          <div className="office-rule-editor__counted">
            <TextField
              label={RULES_FIELD_TITLE}
              name="title"
              autoComplete="off"
              aria-required
              value={words.title}
              error={faults.title ?? refused("title")}
              onChange={(event) =>
                change({ ...words, title: event.target.value })
              }
            />
            {count("title")}
          </div>
          <div className="office-rule-editor__counted">
            <Field
              label={RULES_FIELD_TEXT}
              error={faults.body ?? refused("body")}
            >
              <textarea
                name="body"
                rows={6}
                aria-required
                value={words.body}
                onChange={(event) =>
                  change({ ...words, body: event.target.value })
                }
              />
            </Field>
            {count("body")}
          </div>
          {mine && (
            <section className="office-rule-editor__was">
              <h3>What you wrote</h3>
              {mine.title !== words.title && <b>{mine.title}</b>}
              <p>{mine.body}</p>
              <Button
                onClick={() => {
                  setMine(undefined);
                  kept.set(slot, { words: mine, version });
                  setWords(mine);
                }}
              >
                Use mine
              </Button>
            </section>
          )}
          <div className="office-rule-editor__pair">
            <TextField
              label={RULES_FIELD_CITATION}
              name="citation"
              autoComplete="off"
              aria-required
              value={words.citation}
              error={faults.citation ?? refused("citation")}
              onChange={(event) =>
                change({ ...words, citation: event.target.value })
              }
            />
            <TextField
              label={RULES_FIELD_PAGE}
              name="page"
              inputMode="numeric"
              autoComplete="off"
              aria-required
              value={words.page}
              error={faults.page ?? refused("page")}
              onChange={(event) =>
                change({ ...words, page: event.target.value })
              }
            />
          </div>
          <Checkbox
            label="League decides the rest"
            checked={words.decides}
            onCheckedChange={(decides) => change({ ...words, decides })}
          />
          {rule.edited &&
            rule.seed_title !== null &&
            rule.seed_body !== null && (
              <section className="office-rule-editor__was">
                <h3>Original</h3>
                {rule.seed_title !== rule.title && <b>{rule.seed_title}</b>}
                <p>{rule.seed_body}</p>
                <Button
                  disabled={busy || stale}
                  onClick={() => {
                    write.reset();
                    setRestoring(true);
                  }}
                >
                  {RULES_RESTORE}
                </Button>
              </section>
            )}
          <BookPage rule={rule} />
        </Form>
      </Task>
      {restoring && (
        <ConfirmDialog
          title={`${RULES_RESTORE} ${rule.title}?`}
          confirm={RULES_RESTORE}
          cancel="Keep the change"
          tone="danger"
          busy={busy}
          error={write.error}
          onConfirm={restore}
          onClose={() => {
            write.reset();
            setRestoring(false);
          }}
        >
          {rule.seed_title !== rule.title && (
            <p>
              <b>{rule.seed_title}</b>
            </p>
          )}
          <p>{rule.seed_body}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function BookPage({ rule }: { rule: RuleView }) {
  return (
    <a
      className="office-rule-editor__row"
      href={rule.url}
      target="_blank"
      rel="noreferrer"
    >
      <b>Page {rule.page} of the book</b>
      <ExternalLink size={18} aria-hidden />
    </a>
  );
}

/** A rule as it reads. It is edited in the draft. */
export function RuleReader({
  rule,
  book,
  players,
  onEdit,
  busy,
  onClose,
}: {
  rule: RuleView;
  book: string;
  /** Where players read this very text. */
  players?: string;
  onEdit?: () => void;
  busy: boolean;
  onClose(): void;
}) {
  return (
    <Task
      links
      title={rule.title}
      onClose={onClose}
      className="office-rule-editor"
      footer={
        onEdit && (
          <Button
            variant="primary"
            className="office-rule-editor__edit"
            disabled={busy}
            onClick={onEdit}
          >
            {RULES_EDIT}
          </Button>
        )
      }
    >
      <div className="office-rule-editor__read">
        <article className="office-rule-editor__text">
          <p className="office-rule-editor__source">{`${book}, ${rule.citation}`}</p>
          <p>{rule.body}</p>
          <div className="office-rule-editor__source">
            {rule.league_decides === 1 && <Badge>{GAME_LEAGUE_DECIDES}</Badge>}
            {rule.edited && <Badge>{RULES_EDITED}</Badge>}
          </div>
        </article>
        <div>
          <BookPage rule={rule} />
          {rule.related?.map((other) => (
            <a
              className="office-rule-editor__row"
              key={`${other.label}:${other.url}`}
              href={other.url}
              target="_blank"
              rel="noreferrer"
            >
              <span>
                <b>{other.title}</b>
                <small>{other.label}</small>
              </span>
              <ExternalLink size={18} aria-hidden />
            </a>
          ))}
          {players && (
            <a className="office-rule-editor__row" href={players}>
              <b>As players read it</b>
              <ChevronRight size={18} aria-hidden />
            </a>
          )}
        </div>
      </div>
    </Task>
  );
}
