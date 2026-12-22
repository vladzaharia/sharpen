import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { CircleUserRound } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { MY_APPS } from "../../src/copy";
import { PINNED_HOME } from "../../src/core/app-head";
import { directAppPath, pickServer } from "../../src/core/app-selection";
import { hostMode, publicUrl } from "../../src/hosts";
import {
  ApiError,
  appHref,
  embedded,
  rememberedServer,
  rememberServer,
} from "../client";
import { QueryFailure } from "../dashboard";
import { HockeySweater } from "../entry-sweater";
import { accountHref } from "../hosts";
import { useSignal } from "../offline/signal";
import { Door } from "../shell/door";
import door from "../shell/door.css?url";
import { leave } from "../shell/history";
import { Place } from "../shell/place";
import place from "../shell/place.css?url";
import signalStyle from "../shell/signal.css?url";
import { Styles } from "../shell/styles";
import { useProductTheme } from "../theme";
import { Empty, Pending } from "../ui";
import {
  ExternalLink,
  MembershipActions,
  scopedSearch,
  signInUrl,
  useMembershipRefresh,
} from "../workspace";
import { AppLinks, ClubProfileLink, useAppDirectory } from "./directory";
import { ServerChoice } from "./server-choice";
import { ThemeButton } from "./theme-picker";

export function Launcher() {
  const search = useSearch({ strict: false });
  const router = useRouter();
  const navigate = useNavigate();
  const { list, allowed, clubs, error } = useAppDirectory();
  const requested = embedded ? undefined : search.guild;
  const target =
    list && search.from !== "app"
      ? directAppPath(allowed, rememberedServer(), requested, embedded)
      : undefined;
  useEffect(() => {
    if (!target) return;
    // Hosts are split: the only app opens on its own host, not as a route of this one.
    if (!embedded && hostMode(location.hostname) !== "single")
      leave(publicUrl(target, location.origin), "replace");
    else router.history.replace(target);
  }, [router, target]);
  useEffect(() => {
    if (!embedded && error instanceof ApiError && error.status === 401) {
      const path = location.pathname === PINNED_HOME ? PINNED_HOME : "/apps";
      leave(signInUrl(path + location.search), "replace");
    }
  }, [error]);

  const selected = pickServer(clubs, rememberedServer(), requested);
  const guild = selected?.guildId;
  const refreshMembership = useMembershipRefresh("apps", !!list && !guild);
  const identity = selected?.identity;
  const accountReady = !target && Boolean(list || error);
  const accountGuild = guild ?? requested;
  const signal = useSignal();
  const theme = useProductTheme("launcher", identity?.jersey ?? null);
  const hanger = useRef<HTMLElement>(null);
  // The selected identity is always current. Only its sweater moves.
  useLayoutEffect(() => {
    const shirt = hanger.current?.querySelector(".sweater");
    if (!guild || !shirt?.animate) return;
    const motion = matchMedia("(prefers-reduced-motion: no-preference)");
    if (!motion.matches) return;
    const swing = shirt.animate(
      [
        { rotate: "-4deg", easing: "ease-in-out" },
        { rotate: "3deg", offset: 0.35, easing: "ease-in-out" },
        { rotate: "-1deg", offset: 0.69, easing: "ease-in-out" },
        { rotate: "0deg" },
      ],
      660,
    );
    const settle = () => swing.cancel();
    motion.addEventListener("change", settle);
    return () => {
      motion.removeEventListener("change", settle);
      settle();
    };
  }, [guild]);
  return (
    <>
      <Styles href={signalStyle} />
      <Styles href={place} />
      <Styles href={door} />
      <Door
        signal={signal}
        server={
          // The line is held while the list loads, so the name does not move when it arrives.
          !list && !error ? (
            <span />
          ) : (
            clubs.length > 0 && (
              <ServerChoice
                key={clubs.map(({ guildId }) => guildId).join(":")}
                selected={selected}
                servers={clubs}
                onChange={(id) => {
                  rememberServer(id);
                  void navigate({
                    to: "/apps",
                    search: scopedSearch(search, id, { from: "app" }),
                    replace: true,
                    resetScroll: false,
                  });
                }}
              />
            )
          )
        }
        actions={
          <>
            {selected && !target && <ClubProfileLink club={selected} />}
            {!embedded && (
              <a
                className="launcher-account"
                href={accountReady ? accountHref(accountGuild) : undefined}
                aria-disabled={!accountReady || undefined}
              >
                <CircleUserRound size={19} aria-hidden />
                Account
              </a>
            )}
            <ThemeButton theme={theme} />
          </>
        }
        footer={
          <nav className="shell-door__links" aria-label="Help">
            <ExternalLink href={appHref("/docs/start/apps")}>
              Guides
            </ExternalLink>
            <ExternalLink href={appHref("/terms")}>Terms</ExternalLink>
            <ExternalLink href={appHref("/privacy")}>Privacy</ExternalLink>
            <ExternalLink href="mailto:support@sharpen.here">
              support@sharpen.here
            </ExternalLink>
          </nav>
        }
      >
        <Place id="apps" title={MY_APPS} paint="accent" low>
          <div className="launcher-screen">
            <div className="wardrobe">
              <figure ref={hanger} className="launcher-identity">
                <HockeySweater
                  key={guild ? "club" : "guest"}
                  guild={guild}
                  identity={identity}
                />
                {identity && (
                  <figcaption>
                    {identity.name}
                    {identity.number && (
                      <span className="sr-only"> Jersey {identity.number}</span>
                    )}
                  </figcaption>
                )}
              </figure>
            </div>
            <div className="entry-content">
              <div id="apps" tabIndex={-1} className="entry-body">
                {error && !target ? (
                  <QueryFailure
                    error={error}
                    retry={refreshMembership}
                    accessAction={
                      <MembershipActions retry={refreshMembership} />
                    }
                  />
                ) : !list || target ? (
                  <div className="launcher-pending">
                    <Pending />
                  </div>
                ) : !selected ? (
                  <Empty
                    action={
                      <>
                        <MembershipActions
                          installUrl={list.installUrl}
                          guild={requested}
                          retry={refreshMembership}
                        />
                        <ExternalLink
                          className="button button--secondary"
                          href={appHref("/docs/start/apps")}
                        >
                          App guide
                        </ExternalLink>
                      </>
                    }
                  >
                    {requested
                      ? "Server unavailable."
                      : "No apps available for this account."}
                  </Empty>
                ) : (
                  <AppLinks club={selected} />
                )}
              </div>
            </div>
          </div>
        </Place>
      </Door>
    </>
  );
}
