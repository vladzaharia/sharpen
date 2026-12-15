import { DEMO_SESSION_SECONDS } from "../accounts/lifetimes";
import type { Env } from "../env";
import { Workshop } from "../workshop";
import { reviewGuildId } from "./access";
import { seedReviewClub } from "./club";

// Never pass the Worker's credentials or namespace bindings through to domain code.
// The object identifier only keys replay checks for inputs inside this one team.
function offlineBindings(id: DurableObjectId): Env {
  const values: Partial<Env> = {
    SESSION_SECRET: id.toString(),
    LEAGUE_FETCH: "off",
    LEAGUE_SOURCES_OFF: "",
    RINK_FETCH: "off",
  };
  return new Proxy(values as Env, {
    get(target, key) {
      if (!Object.hasOwn(target, key)) throw new Error("Unavailable in a demo");
      return Reflect.get(target, key);
    },
  });
}

/** A separate SQLite namespace, one team per browser session. No directory, bot or delivery alarms. */
export class ReviewWorkshop extends Workshop {
  constructor(ctx: DurableObjectState, _env: Env) {
    super(ctx, offlineBindings(ctx.id));
  }

  protected override get review() {
    return true;
  }

  protected override async afterMigrations() {
    const { storage } = this.ctx;
    const now = Date.now();
    seedReviewClub(storage, now, reviewGuildId(this.ctx.id));
    if (!storage.kv.get("review-expiry")) {
      const expires = now + DEMO_SESSION_SECONDS * 1000;
      await storage.setAlarm(expires);
      storage.kv.put("review-expiry", expires);
    }
  }

  override async bootstrap(guildId: string) {
    if (guildId !== reviewGuildId(this.ctx.id))
      throw new Error("Invalid demo selection");
  }

  override async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
