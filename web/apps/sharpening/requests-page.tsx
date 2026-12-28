import { Link, useSearch } from "@tanstack/react-router";
import { CircleMinus, Ellipsis, Send } from "lucide-react";
import { useRef, useState } from "react";
import {
  Button,
  Chips,
  ConfirmDialog,
  Empty,
  IconButton,
  Menu,
  MenuItem,
  SearchField,
  Table,
  TextArea,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Plate } from "../../../packages/ui/src/plate";
import { wearOf } from "../../../packages/ui/src/wear";
import { hollowLabel } from "../../../src/hollows";
import { ApiError, type Dashboard } from "../../client";
import { hollowSize, isFire } from "../../hollows/blade";
import { Ring as Drawn } from "../../hollows/ring";
import { grindPaths } from "../../routes";
import { type Leaving, Task } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useDashboardRefresh } from "./dialog";
import asks from "./requests-page.css?url";
import { day, useStock } from "./ring-panes";
import { StockGate, useGrind } from "./rings-page";
import css from "./rings-page.css?url";
import {
  available,
  type HollowRequest,
  searched,
  type Wish,
  wishes,
} from "./stock";
import { Cut, cutWords, Refusal, StockPlace, wornWords } from "./stock-parts";
import { StockScene } from "./stock-scene";

const SIGN = <Sign of="requests" />;
const TITLE = "Hollow requests";
/** The server sends no more than this many. */
const KEPT = 200;
const PAGE = 50;

type Decision = {
  request: HollowRequest;
  /** Everyone else one press answers, when it answers more than one. */
  rest?: HollowRequest[];
  outcome: "resolved" | "dismissed";
};

export function Requests() {
  const { guild } = useWorkspace();
  return (
    <StockGate title={TITLE} sign={SIGN} unread="Couldn’t load requests">
      {(data) => <Asked key={guild} data={data} />}
    </StockGate>
  );
}

const want = (count: number) =>
  count === 1 ? "1 wants it" : `${count} want it`;
const same = (a: HollowRequest, b: HollowRequest) =>
  a.user_id === b.user_id && a.hollow_id === b.hollow_id;

function Asked({ data }: { data: Dashboard }) {
  const grind = useGrind();
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { choose: stock, pane, beside } = useStock(data, grind);
  const resolve = useWrite(guild, data.csrf, false, "always");
  const [decision, setDecision] = useState<Decision>();
  const wants = wishes(data.hollows, data.requests);
  const first = grind && wants[0]?.open === false ? wants[0] : undefined;
  const rest = first ? wants.slice(1) : wants;
  const decide = (next?: Decision) => {
    resolve.reset();
    setDecision(next);
  };
  /** What opens a hollow for booking: one on offer and empty needs a new ring. */
  const opening = ({ ring }: Wish) =>
    ring.enabled
      ? { label: "Replace ring", run: () => stock({ kind: "replace", ring }) }
      : {
          label: `Offer ${cutWords(ring.id)}`,
          run: () => stock({ kind: "offer", add: ring.id }),
        };
  const act = (wish: Wish) => {
    const [oldest, ...others] = wish.requests;
    return wish.open && oldest ? (
      <Button
        onClick={() =>
          decide({ request: oldest, rest: others, outcome: "resolved" })
        }
      >
        {others.length
          ? `Tell ${wish.requests.length} players`
          : `Tell ${oldest.name}`}
      </Button>
    ) : (
      <Button aria-haspopup="dialog" onClick={opening(wish).run}>
        {opening(wish).label}
      </Button>
    );
  };
  const body = (
    <>
      <Styles href={css} />
      <Styles href={asks} />
      {!wants.length && (
        <StockScene lines={["No", "requests"]} art="requests">
          <Link
            className={buttonClass({
              variant: "secondary",
              size: "big",
              wide: true,
            })}
            to={grind ? grindPaths.hollows : "/hollows"}
            search={scopedSearch(search, guild)}
            data-tour="grind-request-stock"
          >
            Hollows
          </Link>
        </StockScene>
      )}
      {rest.length > 0 && (
        <ul className="grind-requests-page__lanes" data-plain="">
          {rest.map((wish) => (
            <li key={wish.ring.id} data-wear={wearOf(wish.ring.id)}>
              <Drawn id={wish.ring.id} />
              <p>
                <Cut id={wish.ring.id} />
                <span data-open={wish.open || undefined}>
                  {wish.open ? "On offer now" : want(wish.requests.length)}
                </span>
              </p>
              <span className="grind-requests-page__lanes-who">
                {wish.requests
                  .slice(0, 4)
                  .map((request) => request.name)
                  .join(", ")}
                {wish.requests.length > 4 &&
                  ` and ${wish.requests.length - 4} more`}
              </span>
              {act(wish)}
            </li>
          ))}
        </ul>
      )}
      {wants.length > 0 && <List data={data} wants={wants} onDecide={decide} />}
      {pane}
      {decision && (
        <Decide
          key={`${decision.request.user_id}:${decision.request.created_at}`}
          data={data}
          decision={decision}
          resolve={resolve}
          close={() => decide()}
        />
      )}
    </>
  );
  if (!first)
    return (
      <StockPlace
        id={TITLE}
        title={TITLE}
        sign={SIGN}
        fact={data.requests.length || undefined}
      >
        <div className="grind-rings-page__stock">{body}</div>
      </StockPlace>
    );
  const label = hollowLabel(first.ring.id);
  return (
    <StockPlace
      id={TITLE}
      title={TITLE}
      sign={SIGN}
      fact={data.requests.length}
      poster={
        <section
          className="grind-requests-page__want"
          data-beside={beside || undefined}
        >
          <div data-paint="accent">
            <h2>
              <span>{hollowSize(label)}</span>
              {isFire(label) && <small> FIRE</small>}
            </h2>
            <figure>
              <Drawn id={first.ring.id} figures />
              <figcaption>{want(first.requests.length)}</figcaption>
            </figure>
            <Button
              variant="ink"
              size="big"
              wide
              aria-haspopup="dialog"
              onClick={opening(first).run}
            >
              {opening(first).label}
            </Button>
          </div>
        </section>
      }
    >
      <div className="grind-rings-page__stock grind-requests-page__under">
        {body}
      </div>
    </StockPlace>
  );
}

function List({
  data,
  wants,
  onDecide,
}: {
  data: Dashboard;
  wants: Wish[];
  onDecide: (next: Decision) => void;
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState("");
  const [count, setCount] = useState(PAGE);
  const rings = new Map(data.hollows.map((ring) => [ring.id, ring]));
  // The one who has waited longest stands first.
  const found = data.requests
    .filter((request) => searched(request, rings.get(request.hollow_id), query))
    .sort((a, b) => a.created_at - b.created_at);
  const hollow = wants.some((wish) => wish.ring.id === picked) ? picked : "";
  const shown = found.filter(
    (request) => !hollow || request.hollow_id === hollow,
  );
  const all = data.requests.length === KEPT;
  const narrowed = Boolean(query.trim() || hollow);
  const clear = () => {
    setQuery("");
    setPicked("");
  };
  const zone = data.settings.timeZone;
  return (
    <div
      className="grind-requests-page__asks"
      data-one={wants.length === 1 || undefined}
      data-tour="requests-list"
    >
      <SearchField
        label="Find a request"
        hideLabel
        placeholder="Find a request"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      {wants.length > 1 && (
        <Chips
          single
          label="Hollow"
          value={[hollow]}
          onChange={([value = ""]) => setPicked(value)}
          options={[
            { value: "", label: "All", count: found.length },
            ...wants.map(({ ring }) => ({
              value: ring.id,
              sign: <Drawn id={ring.id} small />,
              label: cutWords(ring.id),
              count: found.filter((request) => request.hollow_id === ring.id)
                .length,
            })),
          ]}
        />
      )}
      {all && (
        <p className="grind-requests-page__asks-kept">
          {narrowed ? `Of the latest ${KEPT}` : `Latest ${KEPT} requests`}
        </p>
      )}
      {shown.length > 0 ? (
        <Table
          label={TITLE}
          headers={["Player", "Hollow", "Note", "Asked", ""]}
          rows={shown.slice(0, count).map((request, index) => ({
            key: `${request.user_id}:${request.hollow_id}:${request.created_at}`,
            cells: [
              <span key="player" className="grind-requests-page__asks-player">
                <strong>
                  <Worn request={request} />
                  <span title={request.name}>{request.name}</span>
                </strong>
                {request.note && <small>{request.note}</small>}
              </span>,
              <span key="hollow">
                <span className="grind-requests-page__ringed">
                  <Drawn id={request.hollow_id} small />
                  <Cut id={request.hollow_id} />
                </span>
                {/* Where the table is narrow, the day stands under the hollow. */}
                <small className="grind-requests-page__day">
                  {day(request.created_at, zone)}
                </small>
              </span>,
              request.note,
              day(request.created_at, zone),
              <Menu
                key="menu"
                label={`${request.name}, ${cutWords(request.hollow_id)}`}
                trigger={
                  <IconButton
                    variant="quiet"
                    label={`Actions for ${request.name}, ${cutWords(request.hollow_id)}`}
                    data-tour={index ? undefined : "grind-request-notify"}
                  >
                    <Ellipsis size={20} aria-hidden />
                  </IconButton>
                }
              >
                <MenuItem
                  onClick={() => onDecide({ request, outcome: "resolved" })}
                >
                  Mark done
                </MenuItem>
                <MenuItem
                  onClick={() => onDecide({ request, outcome: "dismissed" })}
                >
                  Dismiss
                </MenuItem>
              </Menu>,
            ],
          }))}
        />
      ) : (
        <Empty action={<Button onClick={clear}>Clear filters</Button>}>
          No requests match
        </Empty>
      )}
      {shown.length > count && (
        <Button wide onClick={() => setCount(count + PAGE)}>
          {`Show ${Math.min(PAGE, shown.length - count)} more`}
        </Button>
      )}
    </div>
  );
}

/** The number the player wears, beside their name. Without one there is no plate: an empty one
 * reads as a box to tick. */
function Worn({ request }: { request: HollowRequest }) {
  if (!request.number) return null;
  return (
    <Plate
      number={request.number}
      name={request.name}
      letter={request.letter}
      size={28}
      label={wornWords(request.number, request.letter)}
    />
  );
}

/** The request was answered or changed somewhere else first. */
const gone = (error: unknown) =>
  error instanceof ApiError && error.field === "expectedCreatedAt";

function Decide({
  data,
  decision,
  resolve,
  close,
}: {
  data: Dashboard;
  decision: Decision;
  resolve: ReturnType<typeof useWrite>;
  close: () => void;
}) {
  const { request, outcome } = decision;
  const dismiss = outcome === "dismissed";
  const asked = [request, ...(decision.rest ?? [])];
  const many = asked.length > 1;
  const refresh = useDashboardRefresh(close);
  const [reason, setReason] = useState("");
  const leaving = useRef<Leaving>(null);
  /** Still waiting as they were shown. */
  const waiting = asked.filter((one) =>
    data.requests.some(
      (item) =>
        same(item, one) &&
        item.created_at === one.created_at &&
        item.note === one.note,
    ),
  );
  const stale = !resolve.isPending && (gone(resolve.error) || !waiting.length);
  const open = available(
    data.hollows.find((ring) => ring.id === request.hollow_id),
  );
  const cut = cutWords(request.hollow_id);
  async function settle() {
    if (stale) return void refresh();
    if (resolve.isPending) return;
    try {
      let answered = 1;
      if (many) {
        const result = await resolve.mutateAsync({
          action: "request-resolve",
          hollow: request.hollow_id,
          asked: asked.map((one) => ({
            userId: one.user_id,
            createdAt: one.created_at,
          })),
        });
        answered = (result as { applied: number }).applied;
      } else
        await resolve.mutateAsync({
          action: "request-resolve",
          outcome,
          userId: request.user_id,
          hollow: request.hollow_id,
          expectedCreatedAt: request.created_at,
          reason: dismiss ? reason.trim() || undefined : undefined,
        });
      toast(
        dismiss
          ? "Request dismissed."
          : answered > 1
            ? `${answered} requests done.`
            : "Request done.",
      );
      close();
    } catch {}
  }
  const records = asked.map((one) => (
    <div
      key={`${one.user_id}:${one.created_at}`}
      className="grind-requests-page__record"
    >
      {!many && <Drawn id={one.hollow_id} small />}
      <p>
        <strong>
          <Worn request={one} />
          {one.name}
        </strong>
        <span>
          {many ? "Asked" : `${cut}, asked`}{" "}
          {day(one.created_at, data.settings.timeZone)}
        </span>
        {one.note && <span>{one.note}</span>}
      </p>
    </div>
  ));
  const refusal = stale
    ? "This request was updated or closed."
    : resolve.error?.message;
  if (dismiss) {
    const atReason =
      !stale &&
      resolve.error instanceof ApiError &&
      resolve.error.field === "reason";
    return (
      <Task
        unshared
        title={`Dismiss ${request.name}’s request`}
        busy={resolve.isPending}
        unsaved={reason.trim() !== ""}
        leaving={leaving}
        onClose={close}
        footer={
          <>
            {refusal && !atReason && (
              <Refusal error={resolve.error}>{refusal}</Refusal>
            )}
            <div className="grind-requests-page__ends">
              <Button size="big" onClick={() => leaving.current?.(close)}>
                Keep it
              </Button>
              <Button
                type="submit"
                form="grind-dismiss"
                variant={stale ? "primary" : "danger"}
                size="big"
                aria-disabled={resolve.isPending || undefined}
              >
                {stale ? "Refresh" : "Dismiss"}
              </Button>
            </div>
          </>
        }
      >
        <Styles href={asks} />
        <form
          id="grind-dismiss"
          className="grind-requests-page__dismiss"
          onSubmit={(event) => {
            event.preventDefault();
            void settle();
          }}
        >
          {records}
          <TextArea
            label="Reason"
            hint={`${request.name} reads this.`}
            rows={2}
            maxLength={200}
            value={reason}
            readOnly={resolve.isPending}
            error={atReason ? refusal : null}
            onChange={(event) => {
              if (resolve.error) resolve.reset();
              setReason(event.currentTarget.value);
            }}
          />
        </form>
      </Task>
    );
  }
  return (
    <ConfirmDialog
      tone="primary"
      title={
        many
          ? `Tell ${asked.length} players?`
          : `Mark ${request.name}’s request done?`
      }
      confirm={
        stale ? "Refresh" : many ? `Tell ${asked.length} players` : "Mark done"
      }
      cancel="Keep it"
      busy={resolve.isPending}
      onClose={close}
      onConfirm={() => void settle()}
    >
      <ul className="grind-requests-page__told">
        {!open && (
          <li>
            <CircleMinus size={20} aria-hidden />
            {cut} stays unavailable for booking.
          </li>
        )}
        <li>
          <Send size={20} aria-hidden />
          {many ? `${asked.length} players get` : `${request.name} gets`} a
          message that it is done.
        </li>
      </ul>
      {many && (
        <div className="grind-requests-page__record">
          <Drawn id={request.hollow_id} small />
          <p>
            <strong>{cut}</strong>
          </p>
        </div>
      )}
      {records}
      {refusal && <Refusal error={resolve.error}>{refusal}</Refusal>}
    </ConfirmDialog>
  );
}
