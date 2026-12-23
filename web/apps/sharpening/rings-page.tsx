import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import {
  Disc3,
  Ellipsis,
  History,
  Inbox,
  ListChecks,
  Plus,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import {
  Button,
  Group,
  IconButton,
  Menu,
  MenuItem,
  Table,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Plate } from "../../../packages/ui/src/plate";
import { moduleOn } from "../../../src/core/module-registry";
import { publicUrl } from "../../../src/hosts";
import { type Dashboard, dashboardQuery } from "../../client";
import { Ring as Drawn } from "../../hollows/ring";
import { accessRefused } from "../../query-client";
import { grindPaths, isGrindPath } from "../../routes";
import { Styles } from "../../shell/styles";
import { useTourPlan } from "../../tour/context";
import { scopedSearch, useWorkspace } from "../../workspace";
import lifeStyles from "./ring-life.css?url";
import { Replaced, type StockTask, useStock } from "./ring-panes";
import css from "./rings-page.css?url";
import { life, onOffer, type Ring, remaining, wishes } from "./stock";
import {
  Cut,
  cutWords,
  LifeBar,
  pairsLeft,
  RingLife,
  reserved,
  Stale,
  StockPlace,
  Unread,
  wornWords,
} from "./stock-parts";

const SIGN = <Disc3 aria-hidden />;
const TITLE = "Hollows";

export const useGrind = () =>
  useLocation({ select: (location) => isGrindPath(location.pathname) });

/** The page before its data, without it, and for a person who may not see it. */
export function StockGate({
  title,
  sign,
  unread,
  action,
  children,
}: {
  title: string;
  sign: typeof SIGN;
  unread: string;
  /** The page's own button, which waits with it. */
  action?: ReactNode;
  /** `failed`: the last read did not arrive, so what is shown is older. */
  children: (data: Dashboard, failed: boolean) => ReactNode;
}) {
  const { guild } = useWorkspace();
  const query = useQuery({
    ...dashboardQuery(guild),
    refetchOnWindowFocus: "always",
  });
  const { data } = query;
  const refused = accessRefused(query.error);
  if (data && !refused && !data.schedulingOnly && moduleOn(data, "sharpening"))
    return (
      <Stale
        value={
          query.isError && (
            <Unread said={unread} retry={() => void query.refetch()} />
          )
        }
      >
        {children(data, query.isError)}
      </Stale>
    );
  return (
    <StockPlace
      id={title}
      title={title}
      sign={sign}
      action={data || refused ? undefined : action}
    >
      <Styles href={css} />
      <Styles href={lifeStyles} />
      {data || refused ? (
        <div className="grind-rings-page__none">
          <h2>Sharpening access required</h2>
          <a
            className={buttonClass({ variant: "secondary" })}
            href={publicUrl("/apps", location.origin)}
          >
            My apps
          </a>
        </div>
      ) : query.isError ? (
        <Unread said={unread} retry={() => void query.refetch()} />
      ) : (
        <div
          className="grind-rings-page__ghosts"
          role="status"
          aria-label="Loading"
        >
          {[58, 42, 66, 48, 55].map((width) => (
            <i key={width} style={{ "--w": `${width}%` } as CSSProperties} />
          ))}
        </div>
      )}
    </StockPlace>
  );
}

export function Rings() {
  const { guild } = useWorkspace();
  return (
    <StockGate
      title={TITLE}
      sign={SIGN}
      unread="Couldn’t load the hollows."
      action={
        <div className="grind-rings-page__acts">
          <Button variant="primary" disabled>
            Record usage
          </Button>
        </div>
      }
    >
      {(data) => <Stock key={guild} data={data} />}
    </StockGate>
  );
}

function Stock({ data }: { data: Dashboard }) {
  const grind = useGrind();
  const { choose, pane, stale, beside } = useStock(data, grind);
  const { settings } = data;
  const rings = onOffer(data.hollows, settings);
  const faults = rings.filter((ring) => life(ring, settings).status);
  const empty = !rings.length;
  useTourPlan(
    "officeRing",
    grind
      ? undefined
      : stale || !data.hollows.length
        ? { steps: [] }
        : {
            subject: [
              data.equipment.epoch,
              ...rings.map(
                (ring) => `${ring.id}:${ring.generation}:${remaining(ring)}`,
              ),
            ].join("/"),
            steps: [
              ...(empty ? [] : ["office-ring-cycles"]),
              "hollows-availability",
              "office-common-hollows",
            ],
          },
  );
  const offer = (wide: boolean) => (
    <Button
      className={wide ? "grind-rings-page__wide" : "grind-rings-page__narrow"}
      data-tour="hollows-availability"
      aria-haspopup="dialog"
      onClick={() => choose({ kind: "offer" })}
    >
      <ListChecks size={18} aria-hidden /> Hollows on offer
    </Button>
  );
  const history = (label: ReactNode, className?: string) => (
    <Button
      className={className}
      data-tour={grind ? "grind-ring-history" : "office-ring-history"}
      aria-haspopup="dialog"
      onClick={() => choose({ kind: "history" })}
    >
      {label}
    </Button>
  );
  return (
    <StockPlace
      id={TITLE}
      title={TITLE}
      sign={SIGN}
      fact={empty ? undefined : `${rings.length} on offer`}
      action={
        <div
          className="grind-rings-page__acts"
          data-beside={beside || undefined}
        >
          {!empty && offer(true)}
          <Button
            variant="primary"
            data-tour="hollows-record"
            aria-haspopup="dialog"
            disabled={empty}
            onClick={() => choose({ kind: "usage" })}
          >
            <Plus size={18} aria-hidden /> Record usage
          </Button>
        </div>
      }
    >
      <Styles href={css} />
      <Styles href={lifeStyles} />
      <div
        className="grind-rings-page__stock"
        data-office={!grind || undefined}
        data-beside={(grind && beside) || undefined}
      >
        {empty && (
          <div className="grind-rings-page__none" data-tour="hollows-start">
            <h2>Nothing on offer</h2>
            <Button
              variant="primary"
              data-tour="hollows-availability"
              aria-haspopup="dialog"
              onClick={() => choose({ kind: "offer" })}
            >
              Choose hollows
            </Button>
          </div>
        )}
        {faults.length > 0 && (
          <Faults rings={faults} settings={settings} choose={choose} />
        )}
        {!empty && (
          <ul
            className="grind-rings-page__rings"
            aria-label="Rings on offer"
            data-tour={grind ? "grind-stock" : undefined}
          >
            {rings.map((ring, index) => (
              <Row
                key={ring.id}
                ring={ring}
                first={index === 0}
                grind={grind}
                settings={settings}
                onOpen={() => choose({ kind: "details", ring })}
              />
            ))}
          </ul>
        )}
        {!empty && !grind && (
          <OfficeTable rings={rings} settings={settings} choose={choose} />
        )}
        <div className="grind-rings-page__doors">
          {!empty && offer(false)}
          {data.ringHistory.length > 0 &&
            history(
              <>
                <History size={18} aria-hidden /> Ring history
              </>,
            )}
          <RequestsDoor count={data.requests.length} icon />
        </div>
        <div className="grind-rings-page__twins">
          {data.ringHistory.length > 0 && (
            <Group name="Replaced" action={history("All")}>
              <Replaced data={data} count={3} />
            </Group>
          )}
          {data.requests.length > 0 && (
            <Group name="Asked for" action={<RequestsDoor />}>
              <ul className="grind-rings-page__asked">
                {wishes(data.hollows, data.requests)
                  .slice(0, 3)
                  .map(({ ring, requests }) => (
                    <li key={ring.id}>
                      <Drawn id={ring.id} />
                      <Cut id={ring.id} />
                      <span>
                        {requests.map((request) =>
                          request.number ? (
                            <Plate
                              key={request.user_id}
                              number={request.number}
                              letter={request.letter}
                              size={28}
                              label={`${request.name}, ${wornWords(request.number, request.letter)}`}
                            />
                          ) : (
                            <span key={request.user_id}>{request.name}</span>
                          ),
                        )}
                      </span>
                    </li>
                  ))}
              </ul>
            </Group>
          )}
        </div>
      </div>
      {pane}
    </StockPlace>
  );
}

function RequestsDoor({ count, icon }: { count?: number; icon?: boolean }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className={buttonClass({ variant: "secondary" })}
      to={useGrind() ? grindPaths.requests : "/requests"}
      search={scopedSearch(search, guild)}
    >
      {icon && <Inbox size={18} aria-hidden />} Requests
      {count ? ` ${count}` : ""}
    </Link>
  );
}

type Settings = Dashboard["settings"];

function Faults({
  rings,
  settings,
  choose,
}: {
  rings: Ring[];
  settings: Settings;
  choose: (next: StockTask) => void;
}) {
  return (
    <ul className="grind-rings-page__faults">
      {rings.map((ring, index) => {
        const { status, pairs } = life(ring, settings);
        const kept = ring.reserved ? reserved(ring.reserved) : "";
        return (
          <li key={ring.id} data-status={status}>
            <Drawn id={ring.id} />
            <p>
              <strong>
                {cutWords(ring.id)} is {status}
              </strong>
              <span>
                {status === "empty"
                  ? kept || "None reserved"
                  : [`${pairsLeft(pairs)} left`, kept]
                      .filter(Boolean)
                      .join(", ")}
              </span>
            </p>
            <Button
              variant={index ? "secondary" : "primary"}
              aria-haspopup="dialog"
              onClick={() => choose({ kind: "replace", ring })}
            >
              Replace ring
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function Row({
  ring,
  first,
  grind,
  settings,
  onOpen,
}: {
  ring: Ring;
  first: boolean;
  grind: boolean;
  settings: Settings;
  onOpen: () => void;
}) {
  const { left, full, held, pairs, status } = life(ring, settings);
  return (
    <li data-status={status}>
      <button
        type="button"
        aria-haspopup="dialog"
        data-tour={first ? "hollows-ring" : undefined}
        onClick={onOpen}
      >
        <RingLife ring={ring} settings={settings} />
        <Cut id={ring.id} />
        <LifeBar
          label={`Life of ${cutWords(ring.id)}`}
          left={left}
          full={full}
          held={held}
        />
        <span
          className="grind-rings-page__left"
          data-tour={first && !grind ? "office-ring-cycles" : undefined}
        >
          <strong>{left}</strong> cycles
        </span>
        <span className="grind-rings-page__pairs">
          {status === "empty"
            ? "Empty"
            : status === "low"
              ? `Low, ${pairsLeft(pairs)}`
              : pairsLeft(pairs)}
        </span>
        <span className="grind-rings-page__held">
          {ring.reserved ? reserved(ring.reserved) : null}
        </span>
      </button>
    </li>
  );
}

/** The same rings with every count beside them, where there is room for a table. */
function OfficeTable({
  rings,
  settings,
  choose,
}: {
  rings: Ring[];
  settings: Settings;
  choose: (next: StockTask) => void;
}) {
  return (
    <div className="grind-rings-page__table">
      <Table
        label="Rings on offer"
        headers={[
          "Hollow",
          "Cycles left",
          "Pairs left",
          "Reserved",
          "Pairs on this ring",
          "Pairs all time",
          "",
        ]}
        numeric={[2, 3, 4, 5]}
        rows={rings.map((ring, index) => {
          const { left, full, held, pairs, status } = life(ring, settings);
          return {
            key: ring.id,
            cells: [
              <button
                key="hollow"
                type="button"
                className="grind-rings-page__table-name"
                aria-haspopup="dialog"
                data-tour={index ? undefined : "hollows-ring"}
                onClick={() => choose({ kind: "details", ring })}
              >
                <Drawn id={ring.id} />
                <Cut id={ring.id} />
              </button>,
              <span
                key="life"
                className="grind-rings-page__table-life"
                data-status={status}
                data-tour={index ? undefined : "office-ring-cycles"}
              >
                <LifeBar
                  label={`Life of ${cutWords(ring.id)}`}
                  left={left}
                  full={full}
                  held={held}
                />
                <span>
                  <strong>{left}</strong> of {full}
                </span>
                {status && <em>{status === "low" ? "Low" : "Empty"}</em>}
              </span>,
              pairs,
              ring.reserved ?? 0,
              ring.ring_uses ?? 0,
              ring.completed ?? 0,
              <Menu
                key="menu"
                label={cutWords(ring.id)}
                trigger={
                  <IconButton
                    variant="quiet"
                    label={`Actions for ${cutWords(ring.id)}`}
                  >
                    <Ellipsis size={20} aria-hidden />
                  </IconButton>
                }
              >
                <MenuItem onClick={() => choose({ kind: "remaining", ring })}>
                  Set remaining
                </MenuItem>
                <MenuItem onClick={() => choose({ kind: "replace", ring })}>
                  Replace ring
                </MenuItem>
              </Menu>,
            ],
          };
        })}
      />
    </div>
  );
}
