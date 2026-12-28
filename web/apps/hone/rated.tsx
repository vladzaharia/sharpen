import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  type RateData,
  type RateKind,
  REASONS,
} from "../../../src/team/coaching/rating-types";
import { type HubData, honeQuery } from "./data";
import { forgetDrafts, Rate, readerOf } from "./rate";
import { type RateAt, rateSender } from "./rate-send";

type Rates = Omit<RateAt, "csrf"> & {
  csrf: string;
  mine: RateData["mine"];
  reader: string | undefined;
};

const Context = createContext<Rates | undefined>(undefined);

/** Thumbs are drawn under here, for a viewer whom the data lets rate. */
export function RateProvider({
  data,
  guild,
  team,
  staff,
  children,
}: {
  data:
    | (Pick<HubData, "csrf" | "rate"> & Partial<Pick<HubData, "practice">>)
    | undefined;
  guild: string;
  team: string;
  staff: boolean;
  children: ReactNode;
}) {
  const csrf = data?.csrf;
  const mine = data?.rate?.mine;
  const person = data?.practice?.self?.id;
  const reader = readerOf(guild, team, person);
  useEffect(() => {
    if (data) forgetDrafts(guild, person);
  }, [data, guild, person]);
  const rates = useMemo(
    () =>
      mine && csrf !== undefined
        ? { guild, team, staff, csrf, mine, reader }
        : undefined,
    [guild, team, staff, csrf, mine, reader],
  );
  return <Context.Provider value={rates}>{children}</Context.Provider>;
}

/** The same for a page outside Hone+ that says something of its own. */
export function RateFrom({
  guild,
  team,
  staff,
  children,
}: {
  guild: string;
  team: string;
  staff: boolean;
  children: (data: HubData) => ReactNode;
}) {
  const { data } = useQuery({
    ...honeQuery(guild, team, staff),
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
  if (!data) return null;
  return (
    <RateProvider {...{ data, guild, team, staff }}>
      {children(data)}
    </RateProvider>
  );
}

type Answer = {
  kind: RateKind;
  subject: string;
  /** The answer is about the reader, who may say it was not them. */
  own?: boolean;
};

/** The thumbs of one answer, or nothing where there is none to rate. Around
 * the answer's last lines it puts the thumbs at their end. */
export function Rated({
  subject,
  children,
  ...answer
}: Omit<Answer, "subject"> & {
  subject: string | undefined;
  children?: ReactNode;
}) {
  const rates = useContext(Context);
  if (!rates || !subject) return children ?? null;
  const thumbs = <Thumbs rates={rates} subject={subject} {...answer} />;
  return children ? (
    <div className="hone-rate__beside">
      {children}
      {thumbs}
    </div>
  ) : (
    thumbs
  );
}

function Thumbs({ rates, kind, subject, own }: Answer & { rates: Rates }) {
  const client = useQueryClient();
  const { guild, team, staff } = rates;
  // A Try again after a new sign-in goes with what was read since.
  const csrf = useRef(rates.csrf);
  csrf.current = rates.csrf;
  const sender = useMemo(
    () =>
      rateSender(
        client,
        { guild, team, staff, csrf: () => csrf.current },
        subject,
      ),
    [client, guild, team, staff, subject],
  );
  useEffect(() => {
    sender.open();
    return sender.leave;
  }, [sender]);
  return (
    <Rate
      kind={kind}
      subject={subject}
      value={rates.mine[subject]}
      read={rates.mine}
      reader={rates.reader}
      send={sender.send}
      reasons={REASONS[kind].filter((reason) => own || reason !== "notMe")}
    />
  );
}
