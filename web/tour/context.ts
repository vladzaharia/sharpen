import { createContext, useContext } from "react";
import type { TourDescriptor } from "../../src/core/tours";

/** The tour this page can start, and how. Null where no tour belongs to the page. */
export type TourHere = {
  tour: TourDescriptor;
  start: () => void;
} | null;

export const TourContext = createContext<TourHere>(null);
export const useTourHere = () => useContext(TourContext);
