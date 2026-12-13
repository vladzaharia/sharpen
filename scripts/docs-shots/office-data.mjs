import { registerHooks } from "node:module";

// The app's own imports leave off ".ts"; plain node needs it.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (
        !["ERR_MODULE_NOT_FOUND", "ERR_UNSUPPORTED_DIR_IMPORT"].includes(
          error?.code,
        ) ||
        !specifier.startsWith(".")
      )
        throw error;
      return next(`${specifier}.ts`, context);
    }
  },
});
export const { ONBOARDING } = await import("../../src/core/module-registry.ts");

export const { LEAGUE_SOURCES } = await import(
  "../../src/team/league/sources.ts"
);
export const { assignments } = await import("../../src/core/sections.ts");
hooks.deregister();
