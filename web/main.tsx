import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, useRouterState } from "@tanstack/react-router";
import { lazy, type ReactNode, Suspense, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { adoptWait, settleWait } from "../packages/ui/src/wait";
import { nativeClient } from "../src/core/native-client";
import { entryApp } from "../src/core/sweater";
import { internalPath } from "../src/hosts";
import { feel } from "./apps/device/feel";
import { HomePending } from "./apps/first-frame";
import { adoptCloth } from "./apps/home/cloth";
import { AppPending } from "./apps/shell";
import { askAhead } from "./ask-ahead";
import { clockFeature } from "./brand/clock-feature";
import { registerWorker } from "./offline/register";
import { queryClient } from "./query-client";
import { router } from "./router";
import { guardEdge } from "./shell/edge";
import { onLayer } from "./shell/layers";
import { resetTheme } from "./theme";
import { ComponentProvider, ErrorBoundary } from "./ui";

/** Use the same placement for keyboard and Dynamic Type changes. Centering
 * a multiline draft after the layer reflows can push its actions out again. */
function revealEditingField(field: Element) {
  if (document.activeElement !== field) return;
  if (!(field instanceof HTMLTextAreaElement)) {
    field.scrollIntoView({ block: "center", inline: "nearest" });
    return;
  }
  const panel = field.closest<HTMLElement>(".modal, .sheet");
  // The body scrolls under its head, or the whole panel where that is too little.
  const layer = panel?.hasAttribute("data-unpinned")
    ? panel
    : (panel?.querySelector<HTMLElement>(":scope > .layer-body") ?? panel);
  if (!layer?.clientHeight) return;
  const box = field.getBoundingClientRect();
  const bounds = layer.getBoundingClientRect();
  const style = getComputedStyle(layer);
  const top = bounds.top + parseFloat(style.scrollPaddingTop);
  const bottom = bounds.bottom - parseFloat(style.scrollPaddingBottom);
  // Include the actions when they fit. Scroll heights are rounded to whole
  // pixels while the field and its clearance may fall between pixels.
  const offset = box.top - top;
  const remaining = layer.scrollHeight - layer.clientHeight - layer.scrollTop;
  if (remaining <= offset + 1) layer.scrollTop = layer.scrollHeight;
  else if (offset < 0 || box.bottom > bottom) layer.scrollTop += offset;
  showLastLine(field);
}

/** WebKit can keep the old internal offset when a draft loses a row. */
function showLastLine(field: HTMLTextAreaElement) {
  if (field.selectionStart === field.value.length)
    field.scrollTop = field.scrollHeight;
}

/** Follow only the focused draft and its available space, never scrolling
 * or typing within the sheet. */
function followDraft({ target }: FocusEvent) {
  if (!(target instanceof HTMLTextAreaElement)) return;
  const viewport = target.closest(".modal-viewport, .sheet-viewport");
  if (!viewport) return;
  // WebKit can report the offset from before a resize once more after it.
  // That is not the person scrolling, so the last line comes back.
  let held = false;
  const left = new AbortController();
  const { signal } = left;
  const observer = new ResizeObserver(() => {
    revealEditingField(target);
    held = true;
  });
  target.addEventListener("scroll", () => held && showLastLine(target), {
    signal,
  });
  for (const move of ["pointerdown", "wheel", "keydown", "beforeinput"])
    target.addEventListener(
      move,
      () => {
        held = false;
      },
      { passive: true, signal },
    );
  observer.observe(viewport);
  const body = target.closest(".layer-body");
  if (body) observer.observe(body);
  observer.observe(target, { box: "border-box" });
  signal.addEventListener("abort", () => observer.disconnect());
  target.addEventListener("blur", () => left.abort(), { once: true });
}

/** Measure Dynamic Type independently of rem so updating the root never
 * changes the measurement. The default iOS body is 17 points. */
function followDynamicType() {
  const probe = document.createElement("span");
  probe.className = "ios-body-size";
  Object.assign(probe.style, {
    position: "fixed",
    inset: "0 auto auto 0",
    visibility: "hidden",
    inlineSize: "1em",
    font: CSS.supports("font", "-apple-system-body")
      ? "-apple-system-body"
      : "17px system-ui",
  });
  document.body.appendChild(probe);
  let previous = 17;
  const update = () => {
    const points = parseFloat(getComputedStyle(probe).fontSize);
    if (points === previous) return;
    previous = points;
    document.documentElement.style.fontSize = `${(points / 17) * 100}%`;
    // A live change can move the field being edited below the new footer.
    const active = document.activeElement;
    if (
      active?.matches(
        '.layer-body :is(textarea, input, select, [role="combobox"])',
      )
    )
      requestAnimationFrame(() => revealEditingField(active));
  };
  update();
  new ResizeObserver(update).observe(probe);
}

const RinkPage = lazy(() => import("./rinks/public"));
const rinkPage = /^\/rinks(?:\/|$)/.test(internalPath(new URL(location.href)));
const PlatformApp = lazy(async () => ({
  default: (await import("./apps/office/platform/app")).PlatformApp,
}));
const platform =
  location.pathname === "/platform" ||
  location.pathname.startsWith("/platform/");
/** Around the whole app, so that it has run after every banner of the first drawing. */
function FirstDrawing({ children }: { children: ReactNode }) {
  useLayoutEffect(settleWait, []);
  return children;
}

/** The router draws nothing until it has its first matches, which would blank the frame the page
 * arrived with. */
function Standing() {
  const none = useRouterState({
    router,
    select: (state) => state.matches.length === 0,
  });
  const url = new URL(location.href);
  const app = entryApp(internalPath(url) + url.search);
  if (!none) return null;
  return app ? <AppPending app={app} /> : <HomePending />;
}

const root = document.getElementById("root");
if (root) {
  // One stroke for this document, independent of navigation and score updates.
  document.documentElement.style.setProperty(
    "--clock-feature",
    clockFeature(Math.random()),
  );
  if (!platform) resetTheme();
  const native = nativeClient(navigator.userAgent);
  if (native) document.documentElement.dataset.native = native.platform;
  if (native?.platform === "iOS") {
    followDynamicType();
    document.addEventListener("focusin", followDraft);
  }
  // React inserts the first route sheet at the start of <head> unless it finds a precedence group.
  // Mark the boot links here because the production build combines them into a new link.
  for (const sheet of document.head.querySelectorAll<HTMLLinkElement>(
    'link[rel="stylesheet"]:not([data-precedence])',
  ))
    sheet.dataset.precedence = "foundation";
  guardEdge();
  askAhead(queryClient, new URL(location.href));
  adoptWait(root);
  adoptCloth(root);
  createRoot(root).render(
    <FirstDrawing>
      <ComponentProvider onLayer={onLayer} onFeel={feel}>
        <QueryClientProvider client={queryClient}>
          <ErrorBoundary>
            <Suspense
              fallback={
                platform ? <AppPending app="dashboard" /> : <HomePending />
              }
            >
              {rinkPage ? (
                <RinkPage />
              ) : platform ? (
                <PlatformApp />
              ) : (
                <>
                  <Standing />
                  <RouterProvider router={router} />
                </>
              )}
            </Suspense>
          </ErrorBoundary>
        </QueryClientProvider>
      </ComponentProvider>
    </FirstDrawing>,
  );
  registerWorker(() => queryClient.isFetching());
}
