/** The links that the bar and the foot of every public page share.
 * Paths belong to the one site; `publicUrl` gives each its host. */
export interface SiteLink {
  path: string;
  label: string;
}

/** The places. They stand in the bar, and in its menu where there is no room. */
export const PLACES: readonly SiteLink[] = [
  { path: "/docs", label: "Guides" },
  { path: "/rinks", label: "Rinks" },
  { path: "/docs/start/apps", label: "Get the app" },
];

const LEGAL: readonly SiteLink[] = [
  { path: "/terms", label: "Terms" },
  { path: "/privacy", label: "Privacy" },
];

export const SUPPORT_MAIL = "support@sharpen.here";

/** The foot in its order. "Back to top" follows on a page that scrolls.
 * `to` turns a path into the address on its own host. */
export const footLinks = (to: (path: string) => string = (path) => path) => [
  ...[...PLACES, ...LEGAL].map(({ path, label }) => ({
    href: to(path),
    label,
  })),
  { href: `mailto:${SUPPORT_MAIL}`, label: SUPPORT_MAIL },
];

/** Home's foot, as web/apps/home/apps.tsx shows it. */
export const homeLinks: typeof footLinks = (to = (path) => path) => [
  { href: to("/docs/start/apps"), label: "Guides" },
  ...footLinks(to).filter(
    ({ label }) => !PLACES.some((place) => place.label === label),
  ),
];
