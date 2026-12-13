import {
  Bell,
  CalendarDays,
  CalendarPlus,
  CircleCheck,
  ClipboardCheck,
  Disc3,
  KeyRound,
  LayoutPanelTop,
  type LucideIcon,
  MessageCircleReply,
  MessageSquareMore,
  ReceiptText,
  Search,
  Shield,
  Snowflake,
  Trophy,
  UserRoundPlus,
} from "lucide-react";
import type { RefObject } from "react";
import { TOUR_COPY } from "../../src/copy";
import { type AppId, interfaceMarkPath } from "../../src/core/app-names";
import type { TourDescriptor } from "../../src/core/tours";
import { ChoiceDialog } from "../apps/choice-dialog";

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

export default function TourPicker({
  app,
  anchor,
  items,
  close,
  start,
}: {
  app: AppId;
  anchor: RefObject<HTMLButtonElement | null>;
  items: readonly TourDescriptor[];
  close: () => void;
  start: (tour: TourDescriptor) => void;
}) {
  return (
    <ChoiceDialog
      anchor={anchor}
      title={TOUR_COPY.button}
      heading={
        <div className="tour-product">
          <img
            src={interfaceMarkPath(app, "snow")}
            width="30"
            height="30"
            alt=""
          />
          <h1>{TOUR_COPY.button}</h1>
        </div>
      }
      onClose={close}
      focusKey="tours"
    >
      <ul className="tour-list">
        {items.map((tour) => {
          const Icon = icons[tour.id];
          return (
            <li key={tour.id}>
              <button type="button" onClick={() => start(tour)}>
                {Icon && <Icon size={19} aria-hidden />}
                <strong>{tour.label}</strong>
              </button>
            </li>
          );
        })}
      </ul>
    </ChoiceDialog>
  );
}
