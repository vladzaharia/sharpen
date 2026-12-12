/** What each app is called. No server imports, so the client can read it. */
export const APP_NAMES = {
  player: "Stride",
  gameday: "Bench",
  sharpening: "Grind",
  dashboard: "Front Office",
} as const;

export type AppId = keyof typeof APP_NAMES;
export const appMarkPath = (app: AppId) => `/app-icons/${app}/mark.svg`;
