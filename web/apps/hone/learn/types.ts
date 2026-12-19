import type { LearnPage } from "../data";
import type { HomeProps } from "../hub";

export type Filters = {
  subject?: string;
  game?: string;
  topic?: string;
  group?: number;
  practice?: boolean;
};
export type Props = HomeProps & {
  page: LearnPage;
  detail?: string;
  onBack: () => void;
  filters: Filters;
  change: (settings: Filters) => void;
  coach: (filters: Filters) => void;
};
