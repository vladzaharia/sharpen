import { env, runInDurableObject } from "cloudflare:test";
import { vi } from "vitest";

// A storage alarm follows the real clock. A test whose fake day has passed there would have each alarm ring at once, in the middle of its own steps. Such an alarm is stored far ahead and read back as asked for: it runs only when the test runs it.
const RealDate = Date;
const DAY = 86_400_000;
// The runtime takes no date after 2189, so this stays under it and above any day a test sets.
const AHEAD = 4e12;
const HELD = 5e12;
let patched = false;

export async function holdPastAlarms() {
  if (patched) return;
  await runInDurableObject(
    env.HONE_COORDINATOR.getByName("alarm-probe"),
    (_, { storage }) => {
      const prototype = Object.getPrototypeOf(storage) as DurableObjectStorage;
      const { getAlarm, setAlarm } = prototype;
      prototype.setAlarm = function (time, options) {
        const at = Number(time);
        const passed =
          vi.isFakeTimers() &&
          Date.now() < RealDate.now() &&
          at < RealDate.now() + DAY;
        return setAlarm.call(this, passed ? at + AHEAD : at, options);
      };
      prototype.getAlarm = async function (options) {
        const at = await getAlarm.call(this, options);
        return at !== null && at >= HELD ? at - AHEAD : at;
      };
      patched = true;
    },
  );
}
