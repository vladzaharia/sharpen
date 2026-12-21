import type { AwayReturn } from "../away";
import type { LearnPage } from "../data";
import type { HomeProps } from "../hub";
import type { Selection } from "../practice/catalog";

export type Filters = {
  subject?: string;
  game?: string;
  topic?: string;
  spacing?: string;
  teamNote?: string;
  skills?: Selection;
  away?: AwayReturn;
};
export type Props = HomeProps & {
  page: LearnPage;
  detail?: string;
  onBack: () => void;
  filters: Filters;
  change: (settings: Filters) => void;
};
