import { describe, expect, it } from "vitest";
import dashboard from "./fixtures/dashboard.json";
import settings from "./fixtures/settings.json";
import { admin, guildId, workshop } from "./helpers";

const keys = (value: object) => Object.keys(value).sort();
// The route adds these to the Workshop's answer.
const route = ["channels", "csrf", "roles"];

// The browser checks serve these files as the API's answers: they must keep the real top-level keys.
describe("browser fixtures", () => {
  it("dashboard.json has the keys /api/dashboard returns", async () => {
    expect(keys(dashboard)).toEqual(
      [...keys(await workshop().dashboard(admin, guildId)), ...route].sort(),
    );
  });

  it("settings.json has the keys /api/settings returns", async () => {
    expect(keys(settings)).toEqual(
      [...keys(await workshop().settingsRead(admin, guildId)), ...route].sort(),
    );
  });
});
