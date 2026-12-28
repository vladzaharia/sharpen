import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Check, ChevronDown, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  Button,
  ConfirmDialog,
  DataTable,
  Empty,
  Menu,
  MenuItem,
  SearchField,
  Segmented,
  SelectField,
  Toggle,
  Toolbar,
  toast,
} from "../../../packages/ui/src";
import { AddButton } from "../../../packages/ui/src/add";
import { buttonClass } from "../../../packages/ui/src/buttons";
import {
  counted,
  editionWords,
  FIND_RULE,
  RULEBOOK,
  RULES_CLEAR,
  RULES_FAILED,
  RULES_FILE_CHANGED,
  RULES_NEW_VERSION,
  RULES_NONE,
  RULES_NONE_FOUND,
  RULES_OPEN_FILE,
  RULES_PUBLISH,
  RULES_PUBLISHED,
  RULES_VERSION_ADDED,
  rulesCopyLabel,
  rulesPublishTitle,
  ruleTopicName,
} from "../../../src/copy";
import { publicUrl } from "../../../src/hosts";
import { ruleKey } from "../../../src/mobile/model";
import type { rulesView } from "../../../src/team/rules/api";
import { searchRules, typedWords } from "../../../src/team/rules/search";
import type { RuleView } from "../../../src/team/rules/store";
import { ApiError, get, workspaceKey } from "../../client";
import { playerPaths } from "../../routes";
import { Place } from "../../shell/place";
import { Task } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { AllRules, useRuleLink } from "../../team/rule-link";
import { useScheduleWrite } from "../../team/schedule";
import { scopedSearch, useWorkspace } from "../../workspace";
import { RuleEditor, RuleReader } from "./rule-editor";
import paneCss from "./rule-editor.css?url";
import {
  changedRules,
  firstChange,
  fromTheHit,
  markedParts,
  replacedBy,
  unsavedRule,
} from "./rule-words";
import css from "./rules-page.css?url";
import { EmptyPage, FailedRead, Read } from "./states";

type View = ReturnType<typeof rulesView> & { csrf: string; guildId: string };
type RuleSet = NonNullable<View["league"]>;

const plain = (text: string) => text.replace(/\.$/, "");

// Only a manager gets here: the workspace sends everyone else to their own pages.
export function RulesPage() {
  const { guild, administrator } = useWorkspace();
  return <Directory key={`${guild}:${administrator}`} />;
}

function Frame({
  fact,
  action,
  children,
}: {
  fact?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="office-rules-page__frame">
      <Place
        id="office-rules"
        title={RULEBOOK}
        paint="snow"
        low
        sign={<Sign of="rulebook" />}
        fact={fact && <span className="office-rules-page__count">{fact}</span>}
        action={action && <div className="office-rules-page__do">{action}</div>}
        wide
      >
        <Styles href={css} />
        <Styles href={paneCss} />
        <div className="office-rules-page">{children}</div>
      </Place>
    </div>
  );
}

const rulesQuery = (guild: string, set: string, administrator: boolean) => ({
  queryKey: [...workspaceKey(guild), "team-rules", set, administrator],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<View>("/api/team/rules", { guild, values: set ? { set } : {}, signal }),
  retry: (count: number, error: Error) =>
    !(error instanceof ApiError && error.status < 500) && count < 2,
});

function Directory() {
  const { guild, administrator } = useWorkspace();
  const link = useRuleLink();
  const { set } = link;
  // Only the action that started a draft can open a rule in it.
  const [opening, setOpening] = useState<string>();
  const query = useQuery(rulesQuery(guild, set, administrator));
  const inUse = useQuery({
    ...rulesQuery(guild, "", administrator),
    enabled: !!set,
  });
  const shown = query.data;
  const prior =
    shown?.league?.state === "draft"
      ? replacedBy(shown.league, shown.sets)
      : undefined;
  const replaced = useQuery({
    ...rulesQuery(guild, prior?.id ?? "", administrator),
    enabled: !!prior,
  });
  const go = (next: string, key?: string) => {
    setOpening(key);
    link.select({ set: next });
  };
  const current = <Button onClick={() => go("")}>Current rules</Button>;
  if (set && query.error instanceof ApiError && query.error.status === 404)
    return (
      <Frame>
        <EmptyPage sign={<Sign of="rulebook" />} action={current}>
          Version not found
        </EmptyPage>
      </Frame>
    );
  const data = query.data;
  if (!data || query.isPending)
    return (
      <Frame>
        <Read what="rules" query={query} accessAction={set && current}>
          {() => null}
        </Read>
      </Frame>
    );
  if (
    data.guildId !== guild ||
    (set && data.league?.id !== set) ||
    (!administrator && data.canEdit) ||
    (!data.canEdit && data.league?.state === "draft")
  )
    return (
      <Frame>
        <FailedRead what="rules" retry={() => void query.refetch()} />
      </Frame>
    );
  return (
    <Rules
      key={set}
      data={data}
      inUse={set ? inUse.data : data}
      replaced={prior && replaced.data}
      link={link}
      opening={opening}
      opened={() => setOpening(undefined)}
      go={go}
      refresh={async () => (await query.refetch()).data}
      failure={
        query.isError && (
          <FailedRead
            strip
            what="rules"
            error={query.error}
            retry={() => void query.refetch()}
          />
        )
      }
    />
  );
}

function Lit({ text, typed }: { text: string; typed: string[] }) {
  let at = 0;
  return markedParts(text, typed).map((part) => {
    const key = at;
    at += part.text.length;
    return part.hit ? <mark key={key}>{part.text}</mark> : part.text;
  });
}

function Rules({
  data,
  inUse,
  replaced,
  link,
  opening,
  opened,
  go,
  refresh,
  failure,
}: {
  data: View;
  /** The version everybody reads. */
  inUse?: View;
  /** The published version of the league whose draft is shown. */
  replaced?: View;
  link: ReturnType<typeof useRuleLink>;
  opening?: string;
  opened(): void;
  go(set: string, key?: string): void;
  refresh(): Promise<View | undefined>;
  failure: ReactNode;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const write = useScheduleWrite(guild, data.csrf, "team-rules");
  const { text, topic, target } = link;
  const { league } = data;
  const draft = data.canEdit && league?.state === "draft" ? league : null;
  const published =
    data.canEdit && league?.state === "published" ? league : null;
  const leagueSets = data.sets.filter((one) => one.authority === "league");
  const started =
    published &&
    leagueSets.find(
      (one) =>
        one.state === "draft" &&
        one.provider === published.provider &&
        one.league_ref === published.league_ref,
    );
  const linked = target
    ? data.entries.find((rule) => ruleKey(rule) === target)
    : undefined;
  const [picked, setPicked] = useState<{ set: string; key: string }>();
  const [chosenBook, setBook] = useState<string>();
  const [only, setOnly] = useState(false);
  const [versions, setVersions] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const open = picked
    ? data.entries.find(
        (rule) => rule.rule_set_id === picked.set && rule.key === picked.key,
      )
    : linked;
  useEffect(() => {
    if (!opening || !draft) return;
    setPicked({ set: draft.id, key: opening });
    opened();
  }, [opening, draft, opened]);

  const book =
    data.groups.find((one) => one.id === chosenBook) ??
    data.groups.find((one) => one.id === linked?.rule_set_id) ??
    data.groups.find((one) => one.id === league?.id) ??
    data.groups[0];
  const inLeague = !book || book.id === league?.id;
  const entries = data.entries.filter((rule) => rule.rule_set_id === book?.id);
  const topics = data.topics.filter((one) =>
    entries.some((rule) => rule.topic === one),
  );
  const was = replaced?.entries.filter(
    (rule) => rule.rule_set_id === replaced.league?.id,
  );
  const changed =
    draft && was
      ? changedRules(
          data.entries.filter((rule) => rule.rule_set_id === draft.id),
          was,
        )
      : [];
  const differs = new Set(changed.map(({ rule }) => rule.key));
  const mark = inLeague && draft;
  const sift = (rules: RuleView[]) =>
    searchRules(
      topic ? rules.filter((rule) => rule.topic === topic) : rules,
      text,
    );
  const found = sift(entries).filter(
    (rule) => !(only && mark) || differs.has(rule.key),
  );
  // A search covers every book: the others say how many of theirs match.
  const elsewhere =
    found.length && !text && !topic
      ? []
      : data.groups
          .filter((one) => one !== book)
          .map((one) => ({
            book: one,
            count: sift(
              data.entries.filter((rule) => rule.rule_set_id === one.id),
            ).length,
          }))
          .filter((one) => one.count);
  const others = elsewhere.map((one) => (
    <Button key={one.book.id} onClick={() => setBook(one.book.id)}>
      {counted(one.count, "rule")} in {one.book.title}
    </Button>
  ));
  const gone = !!target && !linked;
  const typed = typedWords(text);

  /** A save on its way keeps its rule. Another rule starts without its refusal. */
  const openRule = (set: string, key: string) => {
    if (write.isPending) return false;
    if (open?.rule_set_id !== set || open.key !== key) write.reset();
    setVersions(false);
    setPicked({ set, key });
    return true;
  };
  const close = () => {
    setPicked(undefined);
    if (target) link.clear();
  };
  const send = (payload: object, done: string, after: (set: string) => void) =>
    write.mutate(payload, {
      onSuccess: (saved) => {
        toast(done);
        after((saved as { setId?: string }).setId ?? "");
      },
      onError: (error) => {
        if (!publishing) toast(error.message || RULES_FAILED, "error");
      },
    });
  const start = (key?: string) => {
    if (!published || write.isPending) return;
    const label = published.revision_label.slice(
      0,
      40 - rulesCopyLabel("").length,
    );
    send(
      {
        action: "rule-set-copy",
        setId: published.id,
        revisionLabel: rulesCopyLabel(label),
      },
      RULES_VERSION_ADDED,
      (created) => created && go(created, key),
    );
  };
  const edit = (rule: RuleView) =>
    started ? go(started.id, rule.key) : start(rule.key);

  if (!data.groups.length)
    return (
      <Frame
        action={
          leagueSets.length > 0 && (
            <VersionButton onClick={() => setVersions(true)}>
              Choose a version
            </VersionButton>
          )
        }
      >
        {failure}
        <EmptyPage
          sign={<Sign of="rulebook" />}
          action={
            data.canEdit && (
              <Link
                className={buttonClass({ variant: "primary" })}
                to="/settings/$section"
                params={{ section: "teams" }}
                search={scopedSearch(search, guild, { part: "rulebooks" })}
              >
                Enable a rulebook
              </Link>
            )
          }
        >
          {plain(RULES_NONE)}
        </EmptyPage>
        {versions && (
          <Versions
            sets={leagueSets}
            current=""
            go={go}
            onClose={() => setVersions(false)}
          />
        )}
      </Frame>
    );
  const beside = !!open || versions;
  // Making a version adds one, so it has the plus.
  const Press = draft || started ? Button : AddButton;
  return (
    <Frame
      fact={entries.length}
      action={
        inLeague && (
          <>
            <VersionButton onClick={() => setVersions(true)}>
              {draft
                ? "Draft"
                : league
                  ? editionWords(league.revision_label)
                  : "Version"}
            </VersionButton>
            {(published || draft) && (
              <Press
                className="office-rules-page__new"
                variant={beside ? "secondary" : "primary"}
                disabled={write.isPending}
                onClick={() => {
                  if (!draft) return started ? go(started.id) : start();
                  const held = unsavedRule(data.entries, draft.id);
                  if (held) {
                    if (openRule(draft.id, held.key))
                      toast(`${held.title} not saved`, "error");
                    return;
                  }
                  write.reset();
                  setPublishing(true);
                }}
              >
                {draft
                  ? RULES_PUBLISH
                  : started
                    ? "Open the draft"
                    : RULES_NEW_VERSION}
              </Press>
            )}
          </>
        )
      }
    >
      {failure}
      {data.canEdit && data.fileChanged && (
        <div className="office-rules-page__note" data-tone="warning">
          <TriangleAlert size={18} aria-hidden />
          <b>{RULES_FILE_CHANGED}</b>
          {league?.source_url && (
            <a
              className={buttonClass({})}
              href={league.source_url}
              target="_blank"
              rel="noreferrer"
            >
              {RULES_OPEN_FILE}
            </a>
          )}
        </div>
      )}
      {mark && (
        <div className="office-rules-page__note">
          <b>{`Draft ${editionWords(mark.revision_label)}`}</b>
          <span>Only administrators see it</span>
        </div>
      )}
      {inLeague &&
        league &&
        !draft &&
        inUse?.league &&
        inUse.league.id !== league.id && (
          <div className="office-rules-page__note">
            <b>{editionWords(league.revision_label)}</b>
            <Button onClick={() => go("")}>Current rules</Button>
          </div>
        )}
      <search>
        <Toolbar label={FIND_RULE}>
          <SearchField
            label={FIND_RULE}
            hideLabel
            placeholder={FIND_RULE}
            name="q"
            value={text}
            onChange={(event) => link.select({ text: event.target.value })}
          />
          {data.groups.length === 2 ? (
            <Segmented
              label="Book"
              hideLabel
              className="office-rules-page__books"
              value={book?.id}
              onValueChange={setBook}
              options={data.groups.map((one) => ({
                value: one.id,
                label: one.title,
              }))}
            />
          ) : (
            data.groups.length > 2 && (
              <SelectField
                label="Book"
                hideLabel
                value={book?.id ?? ""}
                onValueChange={setBook}
                options={data.groups.map((one) => ({
                  value: one.id,
                  label: one.title,
                }))}
              />
            )
          )}
          {mark && (changed.length > 0 || only) && (
            <Toggle pressed={only} onPressedChange={setOnly}>
              Changed <small>{changed.length}</small>
            </Toggle>
          )}
          <Menu
            label="Topic"
            trigger={
              <Button aria-pressed={!!topic}>
                {topic ? ruleTopicName(topic) : "All topics"}
                <ChevronDown size={16} aria-hidden />
              </Button>
            }
          >
            {["", ...topics].map((one) => (
              <MenuItem key={one} onClick={() => link.select({ topic: one })}>
                <span className="office-rules-page__topic">
                  {one ? ruleTopicName(one) : "All topics"}
                  {one === topic && <Check size={18} aria-label="Shown now" />}
                </span>
              </MenuItem>
            ))}
          </Menu>
        </Toolbar>
      </search>
      {gone ? (
        <Empty action={<AllRules clear={link.clear} />}>
          {plain(RULES_NONE_FOUND)}
        </Empty>
      ) : found.length ? (
        <div className="office-rules-page__table" data-beside={beside}>
          <DataTable
            label={book?.title ?? RULEBOOK}
            columns={[
              { key: "name", label: "Rule" },
              { key: "text", label: "Text", long: true },
              { key: "topic", label: "Topic", extra: true },
              { key: "page", label: inLeague ? "Page" : "Number", num: true },
            ]}
            rows={found.map((rule) => ({
              id: rule.key,
              name: rule.title,
              current: open === rule,
              cells: [
                <span key="name">
                  <Lit text={rule.title} typed={typed} />
                  {mark && differs.has(rule.key) && <em>Changed</em>}
                  <small>{ruleTopicName(rule.topic)}</small>
                </span>,
                <span key="text">
                  <Lit text={fromTheHit(rule.body, typed)} typed={typed} />
                </span>,
                ruleTopicName(rule.topic),
                inLeague ? rule.page : rule.citation.split(", p.")[0],
              ],
            }))}
            onOpen={(key) => {
              if (book && openRule(book.id, String(key)) && target)
                link.clear();
            }}
          />
          {others.length > 0 && (
            <div className="office-rules-page__elsewhere">{others}</div>
          )}
        </div>
      ) : !(text || topic || only) ? (
        <EmptyPage sign={<Sign of="rulebook" />} action={others}>
          No rules in this version
        </EmptyPage>
      ) : (
        <Empty
          action={
            <>
              <Button
                onClick={() => {
                  setOnly(false);
                  link.clear();
                }}
              >
                {RULES_CLEAR}
              </Button>
              {others}
            </>
          }
        >
          {text || topic || only
            ? plain(RULES_NONE_FOUND)
            : "No rules in this version"}
        </Empty>
      )}
      {open &&
        !versions &&
        (draft && open.rule_set_id === draft.id ? (
          <RuleEditor
            key={open.key}
            rule={open}
            write={write}
            refresh={async () =>
              (await refresh())?.entries.find(
                (rule) =>
                  rule.key === open.key &&
                  rule.rule_set_id === open.rule_set_id,
              )
            }
            onClose={close}
            onUndo={() => openRule(open.rule_set_id, open.key)}
          />
        ) : (
          <RuleReader
            key={`${open.rule_set_id}:${open.key}`}
            rule={open}
            book={
              data.groups.find((one) => one.id === open.rule_set_id)?.title ??
              RULEBOOK
            }
            players={
              inUse?.entries.some((rule) => ruleKey(rule) === ruleKey(open))
                ? publicUrl(
                    `${playerPaths.rules}?${new URLSearchParams({ guild, rule: ruleKey(open) })}`,
                    location.origin,
                  )
                : undefined
            }
            busy={write.isPending}
            onEdit={
              published && open.rule_set_id === published.id
                ? () => edit(open)
                : undefined
            }
            onClose={close}
          />
        ))}
      {versions && (
        <Versions
          sets={leagueSets}
          current={league?.id ?? ""}
          inUse={inUse?.league?.id}
          go={go}
          onNew={
            started
              ? () => {
                  setVersions(false);
                  start();
                }
              : undefined
          }
          onClose={() => setVersions(false)}
        />
      )}
      {publishing && draft && (
        <ConfirmDialog
          title={
            changed.length
              ? `Publish ${counted(changed.length, "change")}?`
              : rulesPublishTitle(editionWords(draft.revision_label))
          }
          confirm={RULES_PUBLISH}
          cancel="Keep the draft"
          busy={write.isPending}
          error={write.error}
          onConfirm={() =>
            send(
              {
                action: "rule-set-publish",
                setId: draft.id,
                expectedVersion: draft.version,
              },
              RULES_PUBLISHED,
              () => {
                setPublishing(false);
                go("");
              },
            )
          }
          onClose={() => {
            write.reset();
            setPublishing(false);
          }}
        >
          <p>
            Every player and Captain reads it in Stride, Rally and Discord from
            now on.
          </p>
          <Changes all={changed} />
        </ConfirmDialog>
      )}
    </Frame>
  );
}

function VersionButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick(): void;
}) {
  return (
    <Button className="office-rules-page__version" onClick={onClick}>
      <span className="sr-only">Version </span>
      <span>{children}</span>
      <ChevronDown size={16} aria-hidden />
    </Button>
  );
}

/** What players will read otherwise, at most four rules of it. */
function Changes({ all }: { all: ReturnType<typeof changedRules> }) {
  if (!all.length) return null;
  return (
    <ul className="office-rules-page__changes">
      {all.slice(0, 4).map(({ rule, was }) => {
        const { gone, come } = firstChange(was?.body ?? "", rule.body);
        return (
          <li key={rule.key}>
            <b>{rule.title}</b>
            {gone && <s>{gone}</s>}
            {come && <span>{come}</span>}
            {!gone && !come && <span>Title, citation or page</span>}
          </li>
        );
      })}
      {all.length > 4 && <li>{all.length - 4} more</li>}
    </ul>
  );
}

function Versions({
  sets,
  current,
  inUse,
  go,
  onNew,
  onClose,
}: {
  sets: RuleSet[];
  current: string;
  inUse?: string;
  go(set: string): void;
  onNew?: () => void;
  onClose(): void;
}) {
  const ordered = [
    ...sets.filter((one) => one.state === "draft"),
    ...sets.filter((one) => one.state !== "draft" && one.id === inUse),
    ...sets.filter((one) => one.state !== "draft" && one.id !== inUse),
  ];
  return (
    <Task
      links
      title="Versions"
      onClose={onClose}
      footer={onNew && <Button onClick={onNew}>{RULES_NEW_VERSION}</Button>}
    >
      <ul className="office-rules-page__versions">
        {ordered.map((one) => (
          <li key={one.id}>
            <button
              type="button"
              aria-current={one.id === current || undefined}
              onClick={() => {
                onClose();
                if (one.id !== current) go(one.id === inUse ? "" : one.id);
              }}
            >
              <span>
                <b>{editionWords(one.revision_label)}</b>
                <small>
                  {one.state === "draft"
                    ? "Draft"
                    : one.id === inUse
                      ? "In use"
                      : one.title}
                </small>
              </span>
              {one.id === current && <Check size={20} aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
    </Task>
  );
}
