import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  GAME_LEAGUE_DECIDES,
  RULES_EDITED,
  RULES_FILE_CHANGED,
  RULES_NEW_VERSION,
  RULES_NONE_FOUND,
  RULES_OPEN_FILE,
  RULES_PUBLISH,
  RULES_RESTORE,
  RULES_SEARCH,
  RULES_TITLE,
  rulesPublishTitle,
  ruleTopicName,
} from "../../src/copy";
import type { rulesView } from "../../src/team/rules/api";
import { searchRules } from "../../src/team/rules/search";
import type { RuleView } from "../../src/team/rules/store";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  Form,
  Modal,
  Notice,
  PageHeading,
  Panel,
  SelectField,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";

type View = ReturnType<typeof rulesView> & { csrf: string };

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Couldn’t do that. Try again.";

export function RulesPage() {
  const { guild } = useWorkspace();
  const [set, setSet] = useState("");
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-rules", set],
    queryFn: ({ signal }) =>
      get<View>("/api/team/rules", {
        guild,
        values: set ? { set } : {},
        signal,
      }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isError && query.data === undefined)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return (
    <QueryContent query={query}>
      {(data) => <Rules data={data} set={set} setSet={setSet} />}
    </QueryContent>
  );
}

function Rules({
  data,
  set,
  setSet,
}: {
  data: View;
  set: string;
  setSet: (id: string) => void;
}) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const write = useWrite(guild, data.csrf, "team");
  const [text, setText] = useState("");
  const [topic, setTopic] = useState("");
  const [editing, setEditing] = useState<RuleView | null>(null);
  const [publishing, setPublishing] = useState(false);
  const found = useMemo(
    () =>
      searchRules(
        topic ? data.entries.filter((e) => e.topic === topic) : data.entries,
        text,
      ),
    [data.entries, text, topic],
  );
  const draft = data.league?.state === "draft" ? data.league : null;
  const leagueSets = data.sets.filter((one) => one.authority === "league");
  const send = (
    payload: object,
    done: string,
    after?: () => void,
    chosen?: string,
  ) =>
    write.mutate(payload, {
      onSuccess: (saved) => {
        toast(done);
        void client.invalidateQueries({
          queryKey: [...workspaceKey(guild), "team-rules"],
        });
        const created = (saved as { setId?: string }).setId;
        if (chosen === "created" && created) setSet(created);
        after?.();
      },
      onError: (error) => toast(message(error), "error"),
    });
  const groups = [
    { key: "league", title: data.league?.title, url: data.league?.source_url },
    { key: "usah", title: data.usah?.title, url: data.usah?.source_url },
  ] as const;
  return (
    <>
      <PageHeading title={RULES_TITLE}>
        {data.canEdit && data.league && (
          <Button
            disabled={write.isPending}
            onClick={() =>
              send(
                {
                  action: "rule-set-copy",
                  setId: data.league?.id,
                  revisionLabel: `${data.league?.revision_label} (copy)`,
                },
                "Version added.",
                undefined,
                "created",
              )
            }
          >
            {RULES_NEW_VERSION}
          </Button>
        )}
        {draft && (
          <Button
            variant="primary"
            disabled={write.isPending}
            onClick={() => setPublishing(true)}
          >
            {RULES_PUBLISH}
          </Button>
        )}
      </PageHeading>
      <div className="stack">
        {data.fileChanged && (
          <Notice tone="warning">
            {RULES_FILE_CHANGED}.{" "}
            <a href={data.league?.source_url} target="_blank" rel="noreferrer">
              {RULES_OPEN_FILE}
            </a>
          </Notice>
        )}
        <div className="game-filters">
          {leagueSets.length > 1 && (
            <SelectField
              label="Version"
              value={set || data.league?.id || ""}
              options={leagueSets.map((one) => ({
                value: one.id,
                label: `${one.title} ${one.revision_label}${
                  one.state === "draft" ? " (draft)" : ""
                }`,
              }))}
              onValueChange={setSet}
            />
          )}
          <SelectField
            label="Topic"
            empty="All"
            value={topic}
            options={[
              { value: "", label: "All" },
              ...data.topics.map((one) => ({
                value: one,
                label: ruleTopicName(one),
              })),
            ]}
            onValueChange={setTopic}
          />
          <Field label={RULES_SEARCH}>
            <input
              type="search"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
        </div>
        {found.length === 0 ? (
          <Empty
            action={
              <Button
                onClick={() => {
                  setText("");
                  setTopic("");
                }}
              >
                Clear
              </Button>
            }
          >
            {RULES_NONE_FOUND}
          </Empty>
        ) : (
          groups.map((group) => {
            const rows = found.filter((e) => e.group === group.key);
            if (!rows.length) return null;
            return (
              <Panel key={group.key} title={group.title}>
                <div className="record-list">
                  {rows.map((rule) => (
                    <div className="record" key={`${rule.group}:${rule.key}`}>
                      <span className="record-label">
                        <strong>{rule.title}</strong>
                        <span>{rule.body}</span>
                        <a
                          className="muted"
                          href={rule.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {rule.citation}
                        </a>
                      </span>
                      {rule.league_decides === 1 && (
                        <Badge>{GAME_LEAGUE_DECIDES}</Badge>
                      )}
                      {rule.edited && <Badge>{RULES_EDITED}</Badge>}
                      {data.canEdit && rule.group === "league" && (
                        <Button
                          disabled={write.isPending}
                          onClick={() => setEditing(rule)}
                        >
                          Edit
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </Panel>
            );
          })
        )}
      </div>
      {editing && (
        <Modal
          title={editing.title}
          onClose={() => setEditing(null)}
          busy={write.isPending}
          footer={
            <>
              {editing.edited && (
                <Button
                  disabled={write.isPending}
                  onClick={() =>
                    send(
                      {
                        action: "rule-entry-restore",
                        setId: editing.rule_set_id,
                        key: editing.key,
                        expectedVersion: editing.version,
                      },
                      "Restored.",
                      () => setEditing(null),
                    )
                  }
                >
                  {RULES_RESTORE}
                </Button>
              )}
              <Button
                type="submit"
                form="edit-rule"
                variant="primary"
                disabled={write.isPending}
              >
                Save
              </Button>
            </>
          }
        >
          <Form
            id="edit-rule"
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const field = (name: string) => String(form.get(name) ?? "");
              send(
                {
                  action: "rule-entry-save",
                  setId: editing.rule_set_id,
                  key: editing.key,
                  title: field("title").trim(),
                  body: field("body").trim(),
                  citation: field("citation").trim(),
                  page: Number(field("page")),
                  leagueDecides: form.get("leagueDecides") === "on",
                  expectedVersion: editing.version,
                },
                "Saved.",
                () => setEditing(null),
              );
            }}
          >
            <Field label="Title">
              <input
                name="title"
                required
                maxLength={60}
                defaultValue={editing.title}
              />
            </Field>
            <Field
              label="Text"
              error={write.error instanceof Error ? write.error.message : null}
            >
              <textarea
                name="body"
                required
                rows={4}
                maxLength={300}
                defaultValue={editing.body}
              />
            </Field>
            <Field label="Citation">
              <input name="citation" required defaultValue={editing.citation} />
            </Field>
            <Field label="Page">
              <input
                name="page"
                type="number"
                min={1}
                required
                defaultValue={editing.page}
              />
            </Field>
            <label className="check-row">
              <input
                name="leagueDecides"
                type="checkbox"
                defaultChecked={editing.league_decides === 1}
              />
              {GAME_LEAGUE_DECIDES}
            </label>
          </Form>
        </Modal>
      )}
      {publishing && draft && (
        <ConfirmDialog
          title={rulesPublishTitle(draft.revision_label)}
          confirm={RULES_PUBLISH}
          busy={write.isPending}
          error={write.error}
          onClose={() => setPublishing(false)}
          onConfirm={() =>
            send(
              {
                action: "rule-set-publish",
                setId: draft.id,
                expectedVersion: draft.version,
              },
              "Published.",
              () => setPublishing(false),
            )
          }
        >
          <p>{draft.title}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
