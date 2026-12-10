import { iceStore } from "../stick-puck/section";
import type { SectionId, SectionStore } from "./sections";

/** The sections that keep their values in a module's own storage. */
export const SECTION_STORES: Partial<Record<SectionId, SectionStore>> = {
  "ice-times": iceStore,
};
