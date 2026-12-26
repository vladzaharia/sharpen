import { SETTINGS_UNKNOWN } from "../copy";
import { InputError } from "../errors";
import type { Settings } from "../settings";
import {
  INIT_STEPS,
  type InitStep,
  isModuleId,
  MODULES,
  type ModuleId,
  type ModuleSource,
  moduleOn,
  ONBOARDING,
  type OnboardingStep,
  type StepFacts,
  stepDone,
} from "./module-registry";
import { SECTIONS, type SectionId, valueAt } from "./sections";

type Kv = {
  kv: {
    get<T>(key: string): T | undefined;
    put<T>(key: string, value: T): void;
  };
};
type Owner = OnboardingStep["module"];

/** What is kept of one module's steps (settings design 6.4): skips, saves of steps no data can tell, and the finish. */
export type OwnerState = {
  finished_at?: number;
  /** Turned on after the server was set up and not finished yet: its steps are offered. */
  pending?: true;
  skipped: string[];
  saved: string[];
};
/** kv `onboarding`. */
export type OnboardingState = {
  started_at?: number;
  finished_at?: number;
  owners: Partial<Record<Owner, OwnerState>>;
};
/** kv `init:<step>`: the state of one initialise step. */
export type InitState = {
  status: "queued" | "done" | "failed";
  at: number;
  error?: string;
  /** Older checks kept role and channel health together, hiding one of the two Captains checks. */
  slots?: Record<string, string>;
  roles?: Record<string, string>;
  /** The actual posting destination, including a channel inherited from another setting. */
  destinations?: Record<string, string>;
  /** What Discord does not let the bot do in a destination, by the names that Discord uses. */
  lacking?: Record<string, string[]>;
};

const KEY = "onboarding";
const initKey = (step: InitStep) => `init:${step}`;
export const readOnboarding = (storage: Kv): OnboardingState =>
  storage.kv.get<OnboardingState>(KEY) ?? { owners: {} };
export const readInit = (storage: Kv, step: InitStep) =>
  storage.kv.get<InitState>(initKey(step));
export const writeInit = (storage: Kv, step: InitStep, state: InitState) =>
  storage.kv.put(initKey(step), state);

const ownerState = (state: OnboardingState, owner: Owner): OwnerState =>
  state.owners[owner] ?? { skipped: [], saved: [] };

/**
 * Whether the server is offered the whole of setup: it has not finished, and either it has
 * begun or it has never saved a setting. A server that already saved settings counts as set up.
 */
export const setupOffered = (state: OnboardingState, hasSettings: boolean) =>
  !state.finished_at && (state.started_at !== undefined || !hasSettings);

/** Whether a module's steps are offered now: it is on, unfinished, and either setup is offered or it was turned on later. */
export const moduleOffered = (
  state: OnboardingState,
  id: ModuleId,
  modules: ModuleSource,
  hasSettings: boolean,
) =>
  moduleOn(modules, id) &&
  !state.owners[id]?.finished_at &&
  (setupOffered(state, hasSettings) || state.owners[id]?.pending === true);

/**
 * A module was turned on: its steps are offered unless it was finished. A server that saved
 * settings before setup existed is set up already, so only this module's steps are offered.
 */
export function markTurnedOn(
  storage: Kv,
  id: ModuleId,
  hasSettings: boolean,
  now: number,
): void {
  const state = readOnboarding(storage);
  const own = ownerState(state, id);
  if (own.finished_at || own.pending) return;
  storage.kv.put<OnboardingState>(KEY, {
    ...state,
    ...(hasSettings && !state.started_at && !state.finished_at
      ? { finished_at: now }
      : {}),
    owners: { ...state.owners, [id]: { ...own, pending: true } },
  });
}

/** Save or skip a step. The same call again changes nothing. */
export function markStep(
  storage: Kv,
  entry: OnboardingStep,
  how: "saved" | "skipped",
  now: number,
): void {
  const state = readOnboarding(storage);
  const own = ownerState(state, entry.module);
  const skipped = own.skipped.filter((id) => id !== entry.id);
  const saved = own.saved.filter((id) => id !== entry.id);
  // Data tells whether a step with `needs` is done; only a step without it keeps a save.
  if (how === "skipped") skipped.push(entry.id);
  else if (!entry.needs) saved.push(entry.id);
  skipped.sort();
  saved.sort();
  const next: OnboardingState = {
    ...state,
    started_at: state.started_at ?? now,
    owners: { ...state.owners, [entry.module]: { ...own, skipped, saved } },
  };
  if (JSON.stringify(next) !== JSON.stringify(state)) storage.kv.put(KEY, next);
}

/** Setup is finished for these modules, and for the server when it was not. Done again, nothing changes. */
export function finishSetup(
  storage: Kv,
  owners: readonly Owner[],
  now: number,
): void {
  const state = readOnboarding(storage);
  const next: OnboardingState = {
    ...state,
    started_at: state.started_at ?? now,
    finished_at: state.finished_at ?? now,
    owners: { ...state.owners },
  };
  for (const owner of owners) {
    const { pending: _pending, ...own } = ownerState(state, owner);
    next.owners[owner] = { ...own, finished_at: own.finished_at ?? now };
  }
  if (JSON.stringify(next) !== JSON.stringify(state)) storage.kv.put(KEY, next);
}

/** The section that holds a field, and the field. */
const fieldOf = (id: string) => {
  for (const section of SECTIONS) {
    const field = section.fields.find((candidate) => candidate.id === id);
    if (field) return { section: section.id, field };
  }
  return undefined;
};

/**
 * The values of a step save, split by the section that holds each field: the entries
 * `validateSection` checks. A key the step does not edit is refused.
 */
export function stepEntries(
  entry: OnboardingStep,
  values: unknown,
): [SectionId, Record<string, unknown>][] {
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw new InputError(SETTINGS_UNKNOWN);
  const bySection = new Map<SectionId, Record<string, unknown>>();
  for (const [key, value] of Object.entries(values)) {
    const found = entry.fields.includes(key) ? fieldOf(key) : undefined;
    if (!found) throw new InputError(SETTINGS_UNKNOWN, key);
    bySection.set(found.section, {
      ...bySection.get(found.section),
      [key]: value,
    });
  }
  return [...bySection];
}

/** The module switches of the Modules step: a boolean for each module id it names. */
export function moduleChoices(values: unknown): [ModuleId, boolean][] {
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw new InputError(SETTINGS_UNKNOWN);
  return Object.entries(values).map(([id, on]) => {
    if (!isModuleId(id) || typeof on !== "boolean")
      throw new InputError(SETTINGS_UNKNOWN, id);
    return [id, on];
  });
}

/** A stored value as the web reads it: text, a number, a switch, or a list of them. */
type Scalar = string | number | boolean | null;
export type StepValue = Scalar | Scalar[] | undefined;

export type StepView = {
  module: Owner;
  id: string;
  status: "done" | "skipped" | "todo";
  /** The stored value of each field the step edits. */
  values: Record<string, StepValue>;
  /** "N of M with a role", for the Teams step. */
  progress?: { done: number; total: number };
  /** Groups offered by this area's rink settings, if the schedule step is available. */
  groupChoices?: { value: string; label: string }[];
  postTimeLabel?: string;
};
export type SetupView = {
  paused: boolean;
  /** The actual booking panel destination, including a fallback chosen earlier. */
  panelChannelId: string | null;
  /** Send the person to setup: nothing was saved yet, or setup is under way. */
  offered: boolean;
  finishedAt: number | null;
  modules: {
    id: ModuleId;
    name: string;
    on: boolean;
    offered: boolean;
    finishedAt: number | null;
  }[];
  /** The steps to show now: all of them while setup is offered, else only those of a module turned on later. */
  steps: StepView[];
  init: ({ step: InitStep } & InitState)[];
  /** The equipment pool: which servers share it, for the Equipment step. */
  equipment: {
    id: string;
    members: string[];
    exclusive: boolean;
    shared: boolean;
  };
};

/** A team as the last step speaks of it: its channel, its roles and its next ticket. */
export type SetupPlace = {
  teamId: string;
  name: string;
  channelId: string | null;
  roleIds: string[];
  /** Whether the ticket rings those roles. */
  rings: boolean;
  /** When the next game's ticket goes out: days before the game, and the local time. */
  first: { days: number; at: string } | null;
};

export type SetupSource = Pick<SetupView, "paused" | "panelChannelId"> & {
  state: OnboardingState;
  hasSettings: boolean;
  modules: ModuleSource;
  settings: Settings;
  own: Partial<Record<SectionId, Record<string, unknown>>>;
  teams: StepFacts["teams"];
  pooled: boolean;
  equipment: SetupView["equipment"];
  init: Partial<Record<InitStep, InitState>>;
};

/** What `GET /api/setup` answers: each step's status derived from the data. */
export function setupView(source: SetupSource): SetupView {
  const { state, modules } = source;
  const offered = setupOffered(state, source.hasSettings);
  const value = (id: string) => {
    const found = fieldOf(id);
    if (!found) return undefined;
    return found.field.path || found.field.kind === "messages"
      ? valueAt(source.settings, found.field.path ?? id)
      : source.own[found.section]?.[id];
  };
  const ice = source.own["ice-times"];
  const facts: StepFacts = {
    value,
    teams: source.teams,
    pooled: source.pooled,
  };
  const shown = (owner: Owner) =>
    owner === "core"
      ? offered
      : isModuleId(owner) &&
        moduleOffered(state, owner, modules, source.hasSettings);
  return {
    offered,
    paused: source.paused,
    panelChannelId: source.panelChannelId,
    finishedAt: state.finished_at ?? null,
    modules: MODULES.map(({ id, name }) => ({
      id,
      name,
      on: moduleOn(modules, id),
      offered: moduleOffered(state, id, modules, source.hasSettings),
      finishedAt: state.owners[id]?.finished_at ?? null,
    })),
    steps: ONBOARDING.filter((entry) => shown(entry.module)).map((entry) => {
      const own = ownerState(state, entry.module);
      const done = stepDone(entry, facts, own.saved.includes(entry.id));
      return {
        module: entry.module,
        id: entry.id,
        status: done
          ? "done"
          : own.skipped.includes(entry.id)
            ? "skipped"
            : "todo",
        values: Object.fromEntries(
          entry.fields.map((id) => [id, value(id) as StepValue]),
        ),
        ...(entry.module === "stick-puck" && entry.id === "schedule"
          ? {
              ...(Array.isArray(ice?.groupChoices) && ice.groupChoices.length
                ? { groupChoices: ice.groupChoices as StepView["groupChoices"] }
                : {}),
              ...(typeof ice?.postTimeLabel === "string"
                ? { postTimeLabel: ice.postTimeLabel }
                : {}),
            }
          : {}),
        ...(entry.needs === "teams"
          ? {
              progress: {
                done: source.teams.withRole,
                total: source.teams.total,
              },
            }
          : {}),
      };
    }),
    equipment: source.equipment,
    init: INIT_STEPS.flatMap((step) => {
      const init = source.init[step];
      return init ? [{ step, ...init }] : [];
    }),
  };
}
