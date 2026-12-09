import type { Core, Module, Post, PostKind } from "../core/module";
import { renderPanel } from "../discord-ui";
import type { HollowStock } from "../hollows";
import type { Reservation, SessionConfig } from "../model";
import { phase, renderSession } from "../model";
import { sessionLifecycle, workEndsAt } from "../session-state";

/** The Workshop reads the sharpening post kinds need. */
export interface SharpeningHost {
  config(id: string): SessionConfig | undefined;
  bookings(id: string): Reservation[];
  stock(): HollowStock[];
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Session and panel posts: today's behaviour, moved unchanged. */
export function sharpeningModule(host: SharpeningHost): Module {
  const configOf = (post: Post) =>
    post.kind === "session" ? host.config(post.id) : undefined;
  const kind: PostKind = {
    render(_: Core, post) {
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
        ? `${phase(config, nowSeconds())}:${nowSeconds() >= (config.cancellationCloseAt ?? config.startsAt)}`
        : "panel";
    },
    edges(_: Core, post) {
      const config = configOf(post);
      if (!config || config.cancelled) return [];
      return [
        config.startsAt,
        config.publicAt,
        config.bookingCloseAt ?? config.startsAt,
        config.cancellationCloseAt ?? config.startsAt,
        workEndsAt(config),
      ].flatMap((time) => (time === null ? [] : [time * 1000]));
    },
  };
  return {
    id: "sharpening",
    migrations: [],
    enabled: () => true,
    // Sharpening interactions keep their routes in the Workshop.
    owns: () => false,
    route: () => {
      throw new Error("Sharpening routes in the Workshop");
    },
    posts: { session: kind, panel: kind },
    wake: () => [],
    tick: async () => {},
  };
}
