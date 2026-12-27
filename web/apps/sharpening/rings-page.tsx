import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { Ellipsis, History, ListChecks, Plus, Printer } from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  Empty,
  Group,
  IconButton,
  Menu,
  MenuItem,
  Table,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { wearOf } from "../../../packages/ui/src/wear";
import { HOLLOW_REQUESTS } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { publicUrl } from "../../../src/hosts";
import { type Dashboard, dashboardQuery } from "../../client";
import { Ring as Drawn } from "../../hollows/ring";
import { accessRefused } from "../../query-client";
import { grindPaths, isGrindPath } from "../../routes";
import { SideArea, useSide } from "../../shell/area";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { useTourPlan } from "../../tour/context";
import { Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import lifeStyles from "./ring-life.css?url";
import { Replaced, type StockTask, useStock } from "./ring-panes";
import css from "./rings-page.css?url";
import { grindSides } from "./sides";
import { life, onOffer, type Ring, remaining } from "./stock";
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
} from "./stock-parts";
import { StockScene } from "./stock-scene";

const SIGN = <Sign of="hollows" />;
const TITLE = "Hollows";

export const useGrind = () =>
  useLocation({ select: (location) => isGrindPath(location.pathname) });

/** Waits for the page's data, then draws the page, or says why it cannot. */
export function StockGate({
  title,
  sign,
  unread,
  children,
}: {
  title: string;
  sign: typeof SIGN;
  unread: string;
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
  // Nothing says yet what the page is, so nothing of it is promised.
  if (!data && !query.isFetched)
    return (
      <>
        <Styles href={css} />
        <Styles href={lifeStyles} />
        <Pending page />
      </>
    );
  return (
    <StockPlace id={title} title={title} sign={sign}>
      <Styles href={css} />
      <Styles href={lifeStyles} />
      {data || refused ? (
        <Empty
          poster
          action={
            <a
              className={buttonClass({ variant: "secondary" })}
              href={publicUrl("/apps", location.origin)}
            >
              My apps
            </a>
          }
        >
          Sharpening access required
        </Empty>
      ) : (
        <Unread page said={unread} retry={() => void query.refetch()} />
      )}
    </StockPlace>
  );
}

export function Rings() {
  const { guild } = useWorkspace();
  return (
    <StockGate title={TITLE} sign={SIGN} unread="Couldn’t load the hollows">
      {(data) => <Stock key={guild} data={data} />}
    </StockGate>
  );
}

function Stock({ data }: { data: Dashboard }) {
  const grind = useGrind();
  const { choose, pane, stale, beside } = useStock(data, grind);
  const side = useSide();
  const ringOpen = grind && side.name === "ring";
  /** One thing stands beside the page: a tool takes a ring's place, and a ring a tool's. */
  const use = (next: StockTask) => {
    if (ringOpen) side.close();
    choose(next);
  };
  const openRing = (ring: Ring) => {
    if (!grind) return choose({ kind: "details", ring });
    choose();
    side.open(`ring/${ring.id}`);
  };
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
  const offer = (
    <Button
      data-tour="hollows-availability"
      aria-haspopup="dialog"
      onClick={() => use({ kind: "offer" })}
    >
      <ListChecks size={18} aria-hidden /> Hollows on offer
    </Button>
  );
  const history = (label: ReactNode, className?: string) => (
    <Button
      className={className}
      data-tour={grind ? "grind-ring-history" : "office-ring-history"}
      aria-haspopup="dialog"
      onClick={() => use({ kind: "history" })}
    >
      {label}
    </Button>
  );
  return (
    <StockPlace
      id={TITLE}
      title={TITLE}
      sign={SIGN}
      fact={empty ? undefined : rings.length}
      action={
        <div
          className="grind-rings-page__acts"
          data-beside={beside || ringOpen || undefined}
        >
          <Button
            variant="primary"
            data-tour="hollows-record"
            aria-haspopup="dialog"
            disabled={empty}
            onClick={() => use({ kind: "usage" })}
          >
            <Plus size={18} aria-hidden />
            <span className="ui-add__word">Record usage</span>
          </Button>
        </div>
      }
    >
      <Styles href={css} />
      <Styles href={lifeStyles} />
      <div
        className="grind-rings-page__stock"
        data-office={!grind || undefined}
      >
        {empty && (
          <div data-tour="hollows-start">
            <StockScene lines={["Nothing", "on offer"]} art="hollows">
              <Button
                variant="primary"
                size="big"
                wide
                data-tour="hollows-availability"
                aria-haspopup="dialog"
                onClick={() => use({ kind: "offer" })}
              >
                Choose hollows
              </Button>
            </StockScene>
          </div>
        )}
        {faults.length > 0 && (
          <Faults rings={faults} settings={settings} choose={use} />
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
                onOpen={() => openRing(ring)}
              />
            ))}
          </ul>
        )}
        {!empty && !grind && (
          <OfficeTable rings={rings} settings={settings} choose={choose} />
        )}
        <div className="grind-rings-page__doors">
          {!empty && offer}
          {data.ringHistory.length > 0 &&
            history(
              <>
                <History size={18} aria-hidden /> Ring history
              </>,
              "grind-rings-page__past",
            )}
          {grind && <RequestsDoor count={data.requests.length} />}
          {grind && (
            <a
              className={buttonClass({ variant: "secondary" })}
              href={publicUrl("/brand/hollow-chart.pdf", location.origin)}
              target="_blank"
              rel="noreferrer"
            >
              <Printer size={18} aria-hidden /> Hollow chart
            </a>
          )}
        </div>
        <div className="grind-rings-page__twins">
          {data.ringHistory.length > 0 && (
            <Group name="Replaced" action={history("All")}>
              <Replaced data={data} count={3} />
            </Group>
          )}
        </div>
      </div>
      {pane}
      {grind && <SideArea sides={grindSides} place={grindPaths.hollows} />}
    </StockPlace>
  );
}

/** The way to the requests; says how many hollows were asked for. */
function RequestsDoor({ count }: { count: number }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className={buttonClass({ variant: "secondary" })}
      to={useGrind() ? grindPaths.requests : "/requests"}
      search={scopedSearch(search, guild)}
    >
      <Sign of="requests" />{" "}
      {count ? `${HOLLOW_REQUESTS}, ${count}` : HOLLOW_REQUESTS}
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
          <li key={ring.id} data-wear={wearOf(ring.id)} data-status={status}>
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
          <strong>{left}</strong> {left === 1 ? "cycle" : "cycles"}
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
