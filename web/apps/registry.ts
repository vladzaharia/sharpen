import {
  CalendarDays,
  LayoutDashboard,
  type LucideIcon,
  Swords,
  Wrench,
} from "lucide-react";
import type { AppId } from "./run";

/** What the launcher preloads for an app; the server decides who gets it. */
export const APP_REGISTRY: Record<
  AppId,
  { icon: LucideIcon; preload?: () => Promise<unknown> }
> = {
  player: { icon: CalendarDays },
  gameday: { icon: Swords },
  dashboard: { icon: LayoutDashboard },
  sharpening: {
    icon: Wrench,
    preload: () => import("./sharpening/scan-setup"),
  },
};
