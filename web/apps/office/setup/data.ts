import { queryOptions } from "@tanstack/react-query";
import { MODULE_NAMES } from "../../../../src/copy";
import {
  MODULES,
  type ModuleId,
  ONBOARDING,
  switchesModules,
} from "../../../../src/core/module-registry";
import type {
  SetupPlace,
  SetupView,
  StepView,
} from "../../../../src/core/onboarding";
import { SECTIONS, type SectionField } from "../../../../src/core/sections";
import { type Choice, get, workspaceKey } from "../../../client";
import { SETUP_POLL_MS } from "../../../poll";

/** `GET /api/setup`: the steps and initialise state, with what the pickers list. */
export type SetupData = SetupView & {
  csrf: string;
  channels: Choice[];
  forums?: Choice[];
  roles: Choice[];
  places: SetupPlace[];
  /** Read with the lists: who reads each team channel, the roles that can't be rung and the address that asks for more. */
  reach?: Record<string, { everyone: boolean; roleIds: string[] }>;
  silent?: string[];
  allow?: string | null;
};

/** The first read carries the channel and role lists; the polls that follow ask for the state alone and keep them. */
export const setupQuery = (guild: string, lists = false) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "setup"],
    queryFn: async ({ signal, client, queryKey }) => {
      const before = client.getQueryData<SetupData>(queryKey);
      if (!before || lists)
        return get<SetupData>("/api/setup", {
          guild,
          values: { lists: lists ? "fresh" : "1" },
          signal,
        });
      const view = await get<SetupView & { csrf: string }>("/api/setup", {
        guild,
        signal,
      });
      return { ...before, ...view };
    },
    // While the member sync runs, the page looks again until it answers.
    refetchInterval: (query) =>
      query.state.data?.init.some((item) => item.status === "queued")
        ? SETUP_POLL_MS
        : false,
  });

/** A page of the flow: the module switches, the basics, one module's steps, or the finish. */
export type PageKey = "switches" | "basics" | ModuleId | "finish";
export type Page = { key: PageKey; title: string; steps: StepView[] };

export const MODULES_TITLE = "What’s on";
export const BASICS_TITLE = "Basics";
export const FINISH_TITLE = "Final checks";

/** The pages this server is offered, in order: the switches and basics, each module's steps with Teams first, then the finish. */
export function pagesOf(data: SetupData, administrator = true): Page[] {
  const pages: Page[] = [];
  // Only team ranks and team channels can be saved without administrator access.
  const steps = data.steps.filter(
    (step) =>
      administrator ||
      (step.module === "team" &&
        (step.id === "teams" ||
          entryOf(step)?.fields.some(
            (id) => fieldById(id)?.editor === "manager",
          ))),
  );
  const core = (id: string) =>
    steps.filter((step) => step.module === "core" && step.id === id);
  const switches = steps.filter((step) => {
    const entry = entryOf(step);
    return entry && switchesModules(entry);
  });
  if (switches.length)
    pages.push({
      key: "switches",
      title: MODULES_TITLE,
      steps: switches,
    });
  if (core("basics").length)
    pages.push({ key: "basics", title: BASICS_TITLE, steps: core("basics") });
  for (const { id } of MODULES) {
    const own = steps.filter((step) => step.module === id);
    if (own.length)
      pages.push({ key: id, title: MODULE_NAMES[id], steps: own });
  }
  if (administrator)
    pages.push({ key: "finish", title: FINISH_TITLE, steps: [] });
  return pages;
}

/** Each step's group heading on its module's page. */
export const STEP_NAMES: Record<string, string> = {
  "team/roles": "Roles",
  "team/teams": "Teams",
  "team/channels": "Channels",
  "team/league": "League",
  "sharpening/roles": "Roles",
  "sharpening/channels": "Channels",
  "sharpening/rings": "Rings",
  "sharpening/pool": "Equipment",
  "stick-puck/channels": "Channels",
  "stick-puck/schedule": "Weekly posts",
};

export const stepKey = (step: Pick<StepView, "module" | "id">) =>
  `${step.module}/${step.id}`;
export const entryOf = (step: Pick<StepView, "module" | "id">) =>
  ONBOARDING.find(
    (entry) => entry.module === step.module && entry.id === step.id,
  );

/** The declared field behind a step's field id, as the server finds it. */
export const fieldById = (id: string): SectionField | undefined => {
  for (const section of SECTIONS) {
    const found = section.fields.find((field) => field.id === id);
    if (found) return found;
  }
  return undefined;
};

/** Whether a step is settled: done, or skipped. */
export const settled = (step: StepView) => step.status !== "todo";

/** A link can revisit an offered step, up to the first unfinished page.
 * Never use a URL to skip an outstanding choice or add an admin-only page. */
export function resumeAt(pages: Page[], requested?: string): PageKey {
  for (const page of pages) {
    if (page.key === requested || page.steps.some((step) => !settled(step)))
      return page.key;
  }
  return "finish";
}
