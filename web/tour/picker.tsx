import {
  Bell,
  CalendarDays,
  CalendarPlus,
  Check,
  CircleCheck,
  ClipboardCheck,
  Disc3,
  KeyRound,
  LayoutPanelTop,
  ListChecks,
  Lock,
  type LucideIcon,
  Mail,
  MessageCircleReply,
  MessageSquareMore,
  ExternalLink as Outward,
  ReceiptText,
  Search,
  Shield,
  Snowflake,
  Trophy,
  UserRoundPlus,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Climb } from "../../packages/ui/src/climb";
import { ListRow, RowList } from "../../packages/ui/src/rows";
import { TOUR_COPY, TOUR_GUIDES } from "../../src/copy";
import type { AppId } from "../../src/core/app-names";
import {
  resumeStep,
  TOURS,
  type TourDescriptor,
  type TourProgress,
} from "../../src/core/tours";
import { appHref } from "../client";
import { Task } from "../shell/side";
import { Styles } from "../shell/styles";
import { Button } from "../ui";
import { ExternalLink } from "../workspace";
import { useTours } from "./context";
import styles from "./guides.css?url";

const icons: Record<string, LucideIcon> = {
  strideJoin: UserRoundPlus,
  strideAnswer: MessageCircleReply,
  strideIce: Snowflake,
  strideSlot: Disc3,
  strideMessages: Bell,
  rallyReplies: MessageSquareMore,
  rallyGoalie: UserRoundPlus,
  rallyLine: LayoutPanelTop,
  rallyRoll: ClipboardCheck,
  rallyScore: Trophy,
  grindPair: Search,
  grindHollow: Disc3,
  grindFinish: CircleCheck,
  grindReceipt: ReceiptText,
  officeTeam: Shield,
  officeGames: CalendarDays,
  officeSessions: CalendarPlus,
  officeRing: Disc3,
  officeIce: Snowflake,
  officeAccess: KeyRound,
  "teams-manage": Shield,
  "sharpening-manage": Disc3,
  "gameday-captain": Trophy,
};

/** How many tours stand in the sheet before "All". */
const FEW = 3;
const rank = { started: 0, dismissed: 2, done: 3 } as const;

/** Where the person is in a tour: finished, part way through, or nothing to say. */
function reached(tour: TourDescriptor, stored: TourProgress | undefined) {
  if (stored?.status === "done")
    return (
      <>
        <Check size={20} aria-hidden />
        <span className="sr-only">{TOUR_COPY.done}</span>
      </>
    );
  if (stored?.status !== "started" || stored.version !== tour.version) return;
  const source = TOURS.find((item) => item.id === tour.id);
  const step = source?.steps[resumeStep(source, stored)];
  const at = step ? tour.steps.indexOf(step) : -1;
  return TOUR_COPY.position(Math.max(at, 0) + 1, tour.steps.length);
}

/** Guides and tours: the app's tours, its guides and the way to support. */
export default function Guides({
  app,
  only,
  close,
}: {
  app: AppId;
  /** The tours that can run from where the sheet was opened. */
  only?: (tour: TourDescriptor) => boolean;
  close: () => void;
}) {
  const tours = useTours();
  const items = (tours?.items ?? []).filter(only ?? (() => true));
  const progress = tours?.progress ?? {};
  const [all, setAll] = useState(false);
  // Sorted once. A late read appends, so no row moves under a finger.
  const [order, setOrder] = useState<string[]>([]);
  const added = items.filter((tour) => !order.includes(tour.id));
  if (added.length) {
    const at = (tour: TourDescriptor) => {
      const status = progress[tour.id]?.status;
      return status ? rank[status] : 1;
    };
    setOrder([
      ...order,
      ...added.sort((a, b) => at(a) - at(b)).map((tour) => tour.id),
    ]);
  }
  const rows = order.flatMap(
    (id) => items.find((tour) => tour.id === id) ?? [],
  );
  // In the side pane it stands over what is open there. Escape is its own, or the
  // task under it would close too.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const side = document.querySelector(".tour-guides.shell-side--task");
      if (event.key !== "Escape" || !side || side.closest("[inert]")) return;
      if (document.querySelector("[role=dialog],[role=menu]")) return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);
  const list = (shown: TourDescriptor[]) => (
    <RowList
      className="tour-list"
      label={TOUR_COPY.tours}
      cells={{ lead: true, fact: true }}
    >
      {shown.map((tour) => {
        const Icon = icons[tour.id];
        return (
          <ListRow
            key={tour.id}
            item={tour.id}
            name={tour.label}
            lead={Icon && <Icon aria-hidden />}
            fact={reached(tour, progress[tour.id])}
            tone={progress[tour.id]?.status === "done" ? "success" : "neutral"}
            open={
              <button
                type="button"
                onClick={() => {
                  close();
                  tours?.start(tour);
                }}
              />
            }
          />
        );
      })}
    </RowList>
  );

  return (
    <Task
      title={all ? TOUR_COPY.tours : TOUR_COPY.button}
      paint="accent"
      className="shell-side--tall tour-guides"
      back={
        all ? { to: TOUR_COPY.button, onClick: () => setAll(false) } : undefined
      }
      onClose={close}
    >
      <Styles href={styles} />
      {all ? (
        list(rows)
      ) : (
        <>
          {rows.length > 0 && (
            <section className="tour-guides__group">
              <Climb as="div" wide>
                <h2>
                  {TOUR_COPY.tours}
                  {rows.length > FEW && <em> {rows.length}</em>}
                </h2>
                {rows.length > FEW && (
                  <Button onClick={() => setAll(true)}>{TOUR_COPY.all}</Button>
                )}
              </Climb>
              {list(rows.slice(0, FEW))}
            </section>
          )}
          <section className="tour-guides__group">
            <Climb as="h2">{TOUR_COPY.guides}</Climb>
            <RowList label={TOUR_COPY.guides} cells={{ last: true }}>
              {TOUR_GUIDES[app].map(([name, path]) => (
                <ListRow
                  key={path}
                  name={name}
                  open={
                    <ExternalLink href={appHref(path)}>{null}</ExternalLink>
                  }
                  menu={<Outward size={18} aria-hidden />}
                />
              ))}
            </RowList>
          </section>
          <section className="tour-guides__group">
            <Climb as="h2">{TOUR_COPY.support}</Climb>
            <RowList label={TOUR_COPY.support} cells={{ lead: true }}>
              <ListRow
                name={TOUR_COPY.write}
                lead={<Mail aria-hidden />}
                open={
                  <ExternalLink href="mailto:support@sharpen.here">
                    {null}
                  </ExternalLink>
                }
              />
              <ListRow
                name={TOUR_COPY.terms}
                lead={<ListChecks aria-hidden />}
                open={
                  <ExternalLink href={appHref("/terms")}>{null}</ExternalLink>
                }
              />
              <ListRow
                name={TOUR_COPY.privacy}
                lead={<Lock aria-hidden />}
                open={
                  <ExternalLink href={appHref("/privacy")}>{null}</ExternalLink>
                }
              />
            </RowList>
          </section>
        </>
      )}
    </Task>
  );
}
