import type { Core, Module, Post, PostKind } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { bookable, type HollowStock } from "../hollows";
import type { Reservation, SessionConfig } from "../model";
import { phase } from "../model";
import { sessionLifecycle, workEndsAt } from "../session-state";
import { renderSession } from "./discord-session";
import { renderPanel } from "./discord-slot";
import {
  settledNoticeEdit,
  settledNoticeReady,
  settledNoticeSent,
} from "./settled-notices";
import { dayEdges, sessionDay, sessionGame } from "./words";

/** The Workshop reads the sharpening post kinds need. */
export interface SharpeningHost {
  config(id: string): SessionConfig | undefined;
  bookings(id: string): Reservation[];
  stock(): HollowStock[];
  /** The server's time zone. */
  zone(): string;
  /** Expands the session series that are due (future occurrences only). */
  expandSeries(): void;
  /** Tells requesters their hollow can be booked. */
  fulfilRequests(): void;
  /** Queues the sharpeners' list for sessions an hour away. */
  tellSharpeners(): void;
  /** When the next of those lists is due, in ms. */
  sharpenerWake(): number[];
  /** A queued list is rebuilt from the session as it stands, or dropped. */
  sharpenerReady(noticeId: string): "send" | "drop";
}

/** Whether this server has Sharpening on (kv `modules`; on unless a manager turned it off). */
export const sharpeningOn = (core: Pick<Core, "storage">) =>
  moduleOn(modulesOf(core.storage), "sharpening");

/** `request:<hollow>:<user>:<created>`: the hollow of a "Hollow available" notice. */
const REQUEST_NOTICE = /^request:(.+):([^:]+):(\d+)$/;

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Session and panel posts: today's behaviour, moved unchanged. */
export function sharpeningModule(host: SharpeningHost): Module {
  const configOf = (post: Post) =>
    post.kind === "session" ? host.config(post.id) : undefined;
  const kind: PostKind = {
    ring: "ice.session",
    render(core: Core, post) {
      const config = configOf(post);
      if (
        config &&
        !post.message_id &&
        (config.cancelled || config.startsAt <= nowSeconds())
      )
        return null;
      return config
        ? renderSession(
            config,
            host.bookings(post.id),
            nowSeconds(),
            {
              zone: host.zone(),
              game: sessionGame(core.storage.sql, config, host.zone()),
            },
            host.stock(),
          )
        : renderPanel(host.stock());
    },
    phase(_: Core, post) {
      const config = configOf(post);
      // A cancelled session never changes again, so its post retires like a finished one.
      if (config?.cancelled) return "complete";
      const lifecycle = config ? sessionLifecycle(config) : undefined;
      if (lifecycle === "working" || lifecycle === "complete") return lifecycle;
      return config
        ? `${phase(config, nowSeconds())}:${sessionDay(config.startsAt, nowSeconds(), host.zone())}`
        : "panel";
    },
    edges(_: Core, post) {
      const config = configOf(post);
      if (!config || config.cancelled) return [];
      return [
        config.startsAt,
        config.publicAt,
        config.bookingCloseAt ?? config.startsAt,
        ...dayEdges(config.startsAt, host.zone()),
        workEndsAt(config),
      ].flatMap((time) => (time === null ? [] : [time * 1000]));
    },
  };
  return {
    id: "sharpening",
    migrations: [],
    enabled: sharpeningOn,
    // Sharpening interactions keep their routes in the Workshop.
    owns: () => false,
    route: () => {
      throw new Error("Sharpening routes in the Workshop");
    },
    posts: { session: kind, panel: kind },
    // Series wake from storage alone, so nothing wakes for a series while Sharpening is off.
    wake: (core) => {
      const next = core.storage.sql
        .exec<{ next: number | null }>(
          "SELECT MIN(wake_at) AS next FROM session_series",
        )
        .one().next;
      return [...(next === null ? [] : [next]), ...host.sharpenerWake()];
    },
    tick: async () => {
      host.expandSeries();
      host.fulfilRequests();
      host.tellSharpeners();
    },
    // Outcomes are true whenever they arrive; "Hollow available" only while the hollow can still be booked.
    noticeReady: (core, noticeId) => {
      if (settledNoticeReady(core.storage, noticeId)) return "drop";
      if (noticeId.startsWith("bench:")) return host.sharpenerReady(noticeId);
      const hollow = REQUEST_NOTICE.exec(noticeId)?.[1];
      if (hollow === undefined) return "send";
      return host.stock().some((h) => h.id === hollow && bookable(h))
        ? "send"
        : "drop";
    },
    // The request is answered only once its notice is sent or given up; a dropped notice leaves it waiting.
    noticeDone: (core, noticeId) => {
      const [, hollow, user, created] = REQUEST_NOTICE.exec(noticeId) ?? [];
      if (hollow)
        core.storage.sql.exec(
          "DELETE FROM requests WHERE user_id = ? AND hollow_id = ? AND created_at = ?",
          user,
          hollow,
          Number(created),
        );
    },
    noticeSent: (core, noticeId, userId, sent) =>
      settledNoticeSent(core.storage, noticeId, userId, sent),
    noticeEdit: (core, noticeId) => settledNoticeEdit(core.storage, noticeId),
  };
}
