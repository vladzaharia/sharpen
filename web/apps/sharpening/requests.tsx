import { Link, useSearch } from "@tanstack/react-router";
import { Disc3 } from "lucide-react";
import { useState } from "react";
import { ApiError, type Dashboard } from "../../client";
import { FilterBar, ListRow, RowList } from "../../list";
import {
  hollows as hollowsPage,
  requests as requestsPage,
} from "../../navigation";
import { grindPaths } from "../../routes";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { WorkStyles } from "../../sharpening";
import { plural } from "../../team-badges";
import {
  Button,
  ConfirmDialog,
  Empty,
  HollowValue,
  Modal,
  Notice,
  PageHeading,
  Panel,
  RingImage,
  toast,
  when,
} from "../../ui";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useDashboardRefresh, useWorkDialog } from "./dialog";
import { available } from "./rings";

type HollowRequest = Dashboard["requests"][number];
type Decision = { request: HollowRequest; outcome: "resolved" | "dismissed" };
const normalized = (text: string) =>
  text.trim().toLocaleLowerCase().replaceAll("″", '"');

export function RequestList({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { grind, value: decision, show } = useWorkDialog<Decision>();
  const resolve = useWrite(guild, data.csrf);
  const [picked, setHollow] = useState("");
  const [query, setQuery] = useState("");
  const rings = new Map(data.hollows.map((item) => [item.id, item]));
  const asked = data.hollows.filter((ring) =>
    data.requests.some((request) => request.hollow_id === ring.id),
  );
  const hollow = asked.some((ring) => ring.id === picked) ? picked : "";
  const term = normalized(query);
  const shown = data.requests.filter((request) => {
    if (hollow && request.hollow_id !== hollow) return false;
    const item = rings.get(request.hollow_id);
    return (
      !term ||
      normalized(
        [
          request.name,
          item?.label,
          request.note,
          available(item) ? "Available now" : "",
        ].join(" "),
      ).includes(term)
    );
  });
  const groups = asked
    .map((item) => ({
      item,
      count: shown.filter((request) => request.hollow_id === item.id).length,
    }))
    .filter((group) => group.count > 0);
  const selected = decision?.request;
  const ring = selected && rings.get(selected.hollow_id);
  const dismiss = decision?.outcome === "dismissed";
  const stale =
    selected &&
    !resolve.isPending &&
    ((resolve.error instanceof ApiError &&
      resolve.error.field === "expectedCreatedAt") ||
      !data.requests.some(
        (item) =>
          item.user_id === selected.user_id &&
          item.hollow_id === selected.hollow_id &&
          item.created_at === selected.created_at &&
          item.note === selected.note,
      ));
  function choose(next?: Decision) {
    resolve.reset();
    show(next);
  }
  const refresh = useDashboardRefresh(() => choose());
  async function settle() {
    if (!decision || stale || resolve.isPending) return;
    const { request, outcome } = decision;
    try {
      await resolve.mutateAsync({
        action: "request-resolve",
        outcome,
        userId: request.user_id,
        hollow: request.hollow_id,
        expectedCreatedAt: request.created_at,
      });
      toast(
        outcome === "dismissed" ? "Request dismissed." : "Request fulfilled.",
      );
      choose();
    } catch {}
  }
  const List = shown.length > 1 ? Panel : "div";
  const reset = () => {
    setHollow("");
    setQuery("");
  };
  const counted = grind && groups.length > 1;
  const title = dismiss ? "Dismiss request?" : "Mark fulfilled?";
  return (
    <>
      <WorkStyles />
      <PageHeading title={requestsPage.label}>
        <Link
          className="button"
          to={grind ? grindPaths.hollows : "/hollows"}
          search={scopedSearch(search, guild)}
        >
          <Disc3 size={18} aria-hidden /> {hollowsPage.label}
        </Link>
      </PageHeading>
      <div
        className={grind ? "grind-requests" : "stack"}
        data-groups={(grind && asked.length > 1) || undefined}
      >
        <section className="stack hollow-requests" aria-label="Hollow requests">
          {(data.requests.length > 0 || query) && (
            <FilterBar
              search={{
                value: query,
                onChange: setQuery,
                placeholder: "Find request",
              }}
              selects={
                asked.length > 1
                  ? [
                      {
                        label: "Hollow",
                        value: hollow,
                        onChange: setHollow,
                        empty: "All hollows",
                        options: asked.map((item) => ({
                          value: item.id,
                          label: item.label,
                          content: (
                            <HollowValue id={item.id} catalog={data.hollows} />
                          ),
                        })),
                        renderValue: (value) =>
                          value ? (
                            <HollowValue id={value} catalog={data.hollows} />
                          ) : (
                            <span>All</span>
                          ),
                      },
                    ]
                  : []
              }
            />
          )}
          {shown.length > 0 && (
            <div className="spread request-count">
              <strong aria-live="polite">
                {data.requests.length === 200 && !hollow && !term
                  ? `Latest ${plural(shown.length, "request")}`
                  : plural(shown.length, "request")}
              </strong>
              {data.requests.length === 200 && (hollow || term) && (
                <span>Of the latest {data.requests.length}</span>
              )}
              {!grind && (term || hollow) && (
                <Button variant="quiet" onClick={reset}>
                  Clear filter
                </Button>
              )}
            </div>
          )}
          <List data-tour="requests-list">
            {!shown.length ? (
              <Empty
                action={
                  Boolean(term || hollow) && (
                    <Button onClick={reset}>Clear filter</Button>
                  )
                }
              >
                {term || hollow ? "No matching requests." : "No requests."}
              </Empty>
            ) : (
              <RowList
                label="Requests"
                cells={{ lead: true, action: !grind, last: true }}
              >
                {shown.map((request) => {
                  const item = rings.get(request.hollow_id);
                  const fulfill = () =>
                    choose({ request, outcome: "resolved" });
                  const note = [
                    request.note,
                    available(item) ? "Available now" : "",
                    !request.note &&
                      !available(item) &&
                      when(request.created_at / 1000, data.settings.timeZone),
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <ListRow
                      key={`${request.user_id}:${request.hollow_id}:${request.created_at}`}
                      className="list-row--wrap"
                      lead={item && <RingImage ring={item} size={36} />}
                      name={request.name}
                      open={
                        grind ? (
                          <button
                            type="button"
                            aria-haspopup="dialog"
                            onClick={fulfill}
                          />
                        ) : undefined
                      }
                      meta={
                        grind ? (
                          <>
                            {note && <span>{note}</span>}
                            <strong className="grind-request-hollow">
                              {item?.label ?? "Unknown hollow"}
                            </strong>
                          </>
                        ) : (
                          [item?.label, note].filter(Boolean).join(" · ")
                        )
                      }
                      action={
                        <Button
                          variant="quiet"
                          aria-haspopup="dialog"
                          onClick={fulfill}
                        >
                          Fulfill
                        </Button>
                      }
                      menu={
                        <RowMenu label={`${request.name} request actions`}>
                          {grind && (
                            <RowMenuItem onClick={fulfill}>
                              Mark fulfilled
                            </RowMenuItem>
                          )}
                          <RowMenuItem
                            onClick={() =>
                              choose({ request, outcome: "dismissed" })
                            }
                          >
                            Dismiss
                          </RowMenuItem>
                        </RowMenu>
                      }
                    />
                  );
                })}
              </RowList>
            )}
          </List>
        </section>
        {counted && (
          <section aria-label="By hollow" className="stack grind-by-hollow">
            <h2>By hollow</h2>
            <dl className="work-facts">
              {groups.map(({ item, count }) => (
                <div key={item.id}>
                  <dt>
                    <HollowValue id={item.id} catalog={data.hollows} />
                  </dt>
                  <dd>{plural(count, "request")}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </div>
      {selected &&
        (stale ? (
          <Modal
            title="Request changed"
            onClose={refresh}
            footer={
              <Button variant="primary" onClick={refresh}>
                Refresh requests
              </Button>
            }
          >
            <Notice tone="warning">This request was updated or closed.</Notice>
          </Modal>
        ) : (
          <ConfirmDialog
            title={title}
            confirm={dismiss ? "Dismiss" : "Mark fulfilled"}
            tone={dismiss ? "danger" : "primary"}
            busy={resolve.isPending}
            error={resolve.error}
            onClose={() => choose()}
            onConfirm={() => void settle()}
          >
            <div className="stack">
              <p data-tour="grind-request-notify">
                {dismiss
                  ? `Notify ${selected.name} that their request was dismissed.`
                  : `Notify ${selected.name} that their request is complete.`}
              </p>
              <div className="request-stock" data-tour="grind-request-stock">
                <HollowValue id={selected.hollow_id} catalog={data.hollows} />
                {available(ring) ? (
                  <span>Available now</span>
                ) : (
                  !dismiss && (
                    <Notice tone="warning">
                      This hollow stays unavailable for booking.
                    </Notice>
                  )
                )}
              </div>
              {selected.note && <p>{selected.note}</p>}
              <span className="muted">
                {when(selected.created_at / 1000, data.settings.timeZone)}
              </span>
            </div>
          </ConfirmDialog>
        ))}
    </>
  );
}
