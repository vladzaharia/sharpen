import { ArrowLeft, Bell, ChevronDown, UserRound } from "lucide-react";
import type {
  CSSProperties,
  MouseEvent,
  ReactElement,
  ReactNode,
  Ref,
} from "react";
import { Plate } from "../../packages/ui/src";
import { ICE } from "../../packages/ui/src/ice";
import { paintProps } from "../../packages/ui/src/paint";
import {
  APP_NAMES,
  type AppId,
  interfaceMarkPath,
} from "../../src/core/app-names";
import { ProductIcon } from "../product-icon";
import type { Field } from "./stage";

/** A button of the header that opens a menu or a dialog. */
export type Opener = {
  onPress(): void;
  open?: boolean;
  ref?: Ref<HTMLButtonElement>;
};
export type Tool = {
  name: string;
  /** Beside its sign from 768 px. */
  word?: string;
  sign: ReactElement;
} & ({ to: string } | { onPress(): void; to?: undefined });
export type Viewer = {
  /** Missing until it is read, and for somebody without a player's profile. */
  name?: string;
  /** Missing before somebody has one. */
  number?: string;
};
export type Where = {
  name: string;
  sign: ReactElement;
  /** Only where the bench chooses its session. */
  menu?: Opener;
};

const button = "shell-header__button";

/** An app's sign: in the ink on a field, in its colors on the ground. */
export const AppMark = ({
  app,
  night,
}: {
  app: AppId;
  /** On the black of the places. */
  night?: boolean;
}) => (
  <span
    className="shell-header__mark"
    style={
      {
        "--mark": `url("${interfaceMarkPath(app)}")`,
        "--mark-night": `url("${interfaceMarkPath(app, "snow")}")`,
      } as CSSProperties
    }
  >
    <ProductIcon app={app} night={night} alt="" width="26" height="26" />
  </span>
);

const opens = ({ onPress, open, ref }: Opener) => ({
  ref,
  type: "button" as const,
  "aria-haspopup": "dialog" as const,
  "aria-expanded": !!open,
  onClick: onPress,
});

/** On every page: the app, the team, what is new and who is looking. */
export function Header({
  app,
  where,
  viewer,
  tools = [],
  switcher,
  notices,
  account,
  top,
  back,
  backDisabled,
  own,
  home,
  hrefOf,
  onGo,
  view,
  calm,
  aside,
}: {
  app: AppId;
  where?: Where;
  viewer: Viewer;
  tools?: Tool[];
  /** Missing where nobody may leave the app: its name then leads home. */
  switcher?: Opener;
  notices?: Opener & { count: number; "data-tour"?: string };
  account: Opener;
  /** The field it lies on. */
  top: Field | null;
  /** On a phone: outside the bar, and on a place of it that a link in a page led to. */
  back?: () => void;
  /** A page is busy and its step back waits. */
  backDisabled?: boolean;
  /** The step is the page's own, so no list beside it can stand in: it stays at every width. */
  own?: boolean;
  home: string;
  hrefOf(to: string): string;
  onGo(event: MouseEvent<HTMLAnchorElement>, to: string): void;
  /** What stands under its right end, when that is not the field. */
  view?: "ground" | "ice" | "corner" | "field" | "search";
  calm: boolean;
  /** The places stand under its left half. */
  aside?: boolean;
}) {
  const field = top ? paintProps(top.paint, top.quiet) : {};
  const end = top?.far && !aside ? paintProps(top.far) : field;
  /* On a phone the right half of the bar lies on the far paint, the name with it. */
  const whose = end === field ? {} : end;
  const name = APP_NAMES[app];
  const mark = (
    <>
      <AppMark app={app} night={aside} />
      <b className="shell-header__app">{name}</b>
    </>
  );
  const place: ReactNode = where && (
    <>
      <span className="shell-header__team">
        <span>{where.name}</span>
      </span>
      {where.menu && (
        <ChevronDown className="shell-header__more" aria-hidden="true" />
      )}
      <span className="shell-header__sign" aria-hidden="true">
        {where.sign}
      </span>
    </>
  );
  return (
    <header
      className="shell-header"
      data-view={view}
      data-calm={calm || undefined}
      style={{ "--ice": ICE.sheet, "--on-ice": ICE.ink } as CSSProperties}
    >
      {/* Over the places it is as black as they are, also on a light page. */}
      <div
        {...field}
        className="shell-header__side"
        data-night={aside ? "" : undefined}
      >
        {back && (
          <button
            type="button"
            className={`${button} shell-header__back`}
            aria-label="Back"
            data-own={own || undefined}
            onClick={back}
            disabled={backDisabled}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
        )}
        {switcher ? (
          <button
            {...opens(switcher)}
            className={button}
            data-tour="shell-apps"
            aria-label={`${name}, switch app`}
          >
            {mark}
            <ChevronDown className="shell-header__more" aria-hidden="true" />
          </button>
        ) : (
          <a
            className={button}
            data-tour="shell-apps"
            href={hrefOf(home)}
            aria-label={`${name}, home`}
            onClick={(event) => onGo(event, home)}
          >
            {mark}
          </a>
        )}
        {where?.menu ? (
          <button
            {...opens(where.menu)}
            {...whose}
            className={`${button} shell-header__where`}
          >
            {place}
          </button>
        ) : (
          where && (
            <p
              {...whose}
              className={`${button} shell-header__where`}
              title={where.name}
            >
              {place}
            </p>
          )
        )}
      </div>
      <div {...end} className="shell-header__side shell-header__side--right">
        {tools.map((tool) => {
          const inside = (
            <>
              {tool.sign}
              {tool.word && <b className="shell-header__app">{tool.word}</b>}
            </>
          );
          const named = {
            className: button,
            title: tool.name,
            "aria-label": tool.name,
          };
          return tool.to === undefined ? (
            <button
              key={tool.name}
              type="button"
              {...named}
              onClick={tool.onPress}
            >
              {inside}
            </button>
          ) : (
            <a
              key={tool.name}
              href={hrefOf(tool.to)}
              {...named}
              onClick={(event) => onGo(event, tool.to)}
            >
              {inside}
            </a>
          );
        })}
        {notices && (
          <button
            {...opens(notices)}
            className={`${button} shell-header__bell`}
            title="Notices"
            data-tour={notices["data-tour"]}
            aria-label={
              notices.count ? `Notices, ${notices.count} new` : "Notices"
            }
          >
            <Bell aria-hidden="true" />
            {notices.count > 0 && (
              <span className="shell-header__count">
                {notices.count > 99 ? "99+" : notices.count}
              </span>
            )}
          </button>
        )}
        <button
          {...opens(account)}
          className={button}
          data-tour="shell-account"
          title="My account"
          aria-label={[
            "My account",
            [viewer.name, viewer.number].filter(Boolean).join(" "),
          ]
            .filter(Boolean)
            .join(", ")}
        >
          {viewer.number ? (
            <Plate number={viewer.number} />
          ) : (
            <UserRound aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  );
}
