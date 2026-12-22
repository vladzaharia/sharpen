import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, Coins, Wallet } from "lucide-react";
import {
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Button,
  ConfirmDialog,
  Cost,
  Crest,
  Notice,
  Roll,
} from "../../../packages/ui/src";
import {
  type CreditStatement,
  creditRate,
  features,
} from "../../../src/credits/catalog";
import { clubCrest } from "../../brand";
import { get, workspaceKey } from "../../client";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { plural } from "../../team/format";
import { todayQuery } from "../gameday/data";
import { meQuery } from "../player/api";
import styles from "./cost-sheet.css?url";
import { type Club, type Payer, resetDay } from "./credit-view";

type Scope = { guild: string; team: string; staff: boolean };

/** The account that pays, as far as this person may know it. */
export type Account = { left: number; resets?: string };

/** The balance beside a price. A player never learns what a team has left. */
export function useAccount({ guild, team, staff }: Scope, payer: Payer) {
  const known = staff ? payer === "team" : payer === "player";
  const surface = staff ? "gameday" : "player";
  const { data } = useQuery({
    queryKey: [...workspaceKey(guild), "credits", "left", surface, team],
    queryFn: ({ signal }) =>
      get<CreditStatement>(`/api/${surface}/credits`, {
        guild,
        values: { team },
        signal,
      }),
    enabled: known && !!guild && !!team,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  });
  return data && known ? accountOf(data.balance) : undefined;
}

export const accountOf = (balance: CreditStatement["balance"]): Account => ({
  left: balance.available,
  ...(balance.included > 0 && { resets: resetDay(balance.month) }),
});

/** The team that pays, from what the app has loaded already. */
export function useClub({ guild, team, staff }: Scope): Club | undefined {
  const today = useQuery({ ...todayQuery(guild), enabled: false }).data;
  const me = useQuery({ ...meQuery(guild), enabled: false }).data;
  const club = (staff ? today?.teams : me?.teams)?.find(
    ({ id }) => id === team,
  );
  return club && { id: club.id, ...clubCrest(club) };
}

export type CostSheetProps = {
  title: string;
  /** What it is for, in two words: an opponent or a day. */
  fact?: string;
  cost: number;
  payer: Payer;
  club?: Club;
  /** Left out while it is loading, and where this person may not know it. */
  account?: Account;
  action: string;
  /** `confirm`: one thing on the paper you sign. `desk`: the end of a longer
   * task, and one itself: a pane from 1100 px. */
  form?: "confirm" | "desk";
  /** Of `confirm`: a picture over the full width. */
  film?: ReactNode;
  /** One line for each part, where there are several. */
  children?: ReactNode;
  busy?: boolean;
  /** Why it cannot be done any more. Nothing is spent, and this sheet cannot spend. */
  refusal?: string;
  /** Goes to the credits when there are too few. */
  credits?: () => void;
  onConfirm: () => unknown;
  onClose: () => void;
};

/** One press spends once: the sheet is shut to a second one until the first is answered. */
function useOnce(run: () => unknown) {
  const pressed = useRef(false);
  const [running, setRunning] = useState(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return {
    running,
    press() {
      if (pressed.current) return;
      pressed.current = true;
      setRunning(true);
      void Promise.resolve()
        .then(run)
        .catch(() => {})
        .finally(() => {
          pressed.current = false;
          if (mounted.current) setRunning(false);
        });
    },
  };
}

/** What it costs, what is left after it, one button. */
export function CostSheet({ form = "confirm", ...props }: CostSheetProps) {
  const { cost, account, refusal, onConfirm } = props;
  const { running, press } = useOnce(onConfirm);
  const short = account && account.left < cost ? cost - account.left : 0;
  const at = {
    ...props,
    busy: props.busy || running,
    short,
    onConfirm: () => {
      if (!short && !refusal && !props.busy) press();
    },
  };
  // Its styles hold back the sheet alone. Without this the screen under it is
  // hidden while they load, and what opened the sheet forgets it did.
  return (
    <Suspense fallback={null}>
      <Styles href={styles} />
      {form === "desk" ? <Desk {...at} /> : <Fare {...at} />}
    </Suspense>
  );
}

type Shown = Omit<CostSheetProps, "form"> & { short: number };

function Left({
  account,
  cost,
  short,
}: Pick<Shown, "account" | "cost" | "short">) {
  if (!account) return null;
  return (
    <>
      {!short && cost > 0 && (
        <>
          <Roll value={account.left} />
          <ArrowRight aria-hidden="true" />
          <span className="sr-only">to</span>
        </>
      )}
      <Roll value={short ? account.left : account.left - cost} /> left
    </>
  );
}

function Payers({ payer, club }: Pick<Shown, "payer" | "club">) {
  if (payer === "player")
    return (
      <>
        <Wallet aria-hidden="true" />
        Yours
      </>
    );
  return (
    <>
      {club && <Crest team={club} size={22} decorative />}
      {club?.name ?? "Team credits"}
    </>
  );
}

function Fare(props: Shown) {
  const { title, fact, cost, short, account, film, refusal } = props;
  return (
    <ConfirmDialog
      title={title}
      paint={short ? "trouble" : "snow"}
      cancel={short || refusal ? "Close" : "Cancel"}
      confirm={props.action}
      busy={props.busy}
      disabled={short > 0 || !!refusal}
      onConfirm={props.onConfirm}
      onClose={props.onClose}
    >
      <div className="hone-cost-sheet" data-short={short > 0 || undefined}>
        {film && <div className="hone-cost-sheet__film">{film}</div>}
        {fact && !film && <span className="hone-cost-sheet__fact">{fact}</span>}
        <div className="hone-cost-sheet__row">
          <span className="hone-cost-sheet__cost">
            <Roll value={cost} />
            <span className="sr-only"> credits</span>
          </span>
          <span className="hone-cost-sheet__then">
            {account && (
              <span>
                <Left {...props} />
              </span>
            )}
            <small>
              {short > 0 ? (
                <>
                  <CircleAlert aria-hidden="true" />
                  {short} short
                  {account?.resets && ` until ${account.resets}`}
                </>
              ) : (
                <Payers {...props} />
              )}
            </small>
          </span>
        </div>
        {short > 0 && account && (
          <span className="hone-cost-sheet__tank" aria-hidden="true">
            {Array.from({ length: cost }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: units have no other name
              <i key={i} data-short={i >= account.left || undefined} />
            ))}
          </span>
        )}
        {props.children}
        {refusal && (
          <p className="hone-cost-sheet__refusal" role="alert">
            <CircleAlert aria-hidden="true" />
            {refusal}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}

/** No still to show here: the price is the big thing under the head. */
function Desk(props: Shown) {
  const { title, fact, cost, short, account, refusal, busy } = props;
  return (
    <Task
      title={title}
      fact={fact}
      paint={short ? "trouble" : "snow"}
      busy={busy}
      onClose={props.onClose}
      footer={
        <div className="hone-cost-sheet__desk-buttons">
          <Button size="big" onClick={props.onClose} disabled={busy}>
            {refusal ? "Close" : "Cancel"}
          </Button>
          {short > 0 && props.credits ? (
            <Button size="big" variant="primary" onClick={props.credits}>
              <Coins aria-hidden="true" />
              Credits
            </Button>
          ) : (
            <Button
              size="big"
              variant="primary"
              disabled={busy || short > 0 || !!refusal}
              onClick={props.onConfirm}
            >
              {props.action}
            </Button>
          )}
        </div>
      }
    >
      <div
        className="hone-cost-sheet hone-cost-sheet--desk"
        data-short={short > 0 || undefined}
      >
        <div className="hone-cost-sheet__row">
          <span className="hone-cost-sheet__cost">
            <Roll value={cost} />
            <small> {cost === 1 ? "credit" : "credits"}</small>
          </span>
          <span className="hone-cost-sheet__then">
            <span>
              {props.payer === "team" && props.club ? (
                <Crest team={props.club} size={32} decorative />
              ) : props.payer === "player" ? (
                <Wallet aria-hidden="true" />
              ) : null}
              {account ? (
                <span>
                  <Left {...props} />
                </span>
              ) : (
                props.payer === "team" && (
                  <span>{props.club?.name ?? "Team credits"}</span>
                )
              )}
            </span>
            {short > 0 && (
              <small role="alert">
                <CircleAlert aria-hidden="true" />
                {plural(short, "credit")} short
              </small>
            )}
          </span>
        </div>
        {props.children}
        {refusal && <Notice tone="error">{refusal}</Notice>}
      </div>
    </Task>
  );
}

const rate = creditRate("goalie").replace(/^\d+ /, "");

/** The price of a goalie clip above the button that spends at once: the form is its own confirmation. */
export function CostLine({
  cost,
  account,
  club,
}: Pick<CostSheetProps, "account" | "club"> & {
  /** Left out until the length of the clip is known: then the rate stands here. */
  cost?: number;
}) {
  const price = cost ?? features.goalie.credits;
  const short =
    cost !== undefined && account && account.left < cost
      ? cost - account.left
      : 0;
  return (
    <Suspense fallback={null}>
      <Styles href={styles} />
      <div
        className="hone-cost-sheet__line"
        role="status"
        data-short={short > 0 || undefined}
      >
        {short > 0 && (
          <p className="hone-cost-sheet__line-short">
            <CircleAlert aria-hidden="true" />
            {plural(short, "credit")} short
          </p>
        )}
        <Cost
          price={
            <>
              <Roll value={price} />
              <small>
                {" "}
                {cost === undefined ? rate : price === 1 ? "credit" : "credits"}
              </small>
            </>
          }
          left={
            <>
              {club && <Crest team={club} size={32} decorative />}
              <span>
                {account ? (
                  <Left account={account} cost={cost ?? 0} short={short} />
                ) : (
                  (club?.name ?? "Team credits")
                )}
              </span>
            </>
          }
        />
      </div>
    </Suspense>
  );
}
