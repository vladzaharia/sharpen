import { nativeClient } from "../src/core/native-client";

/**
 * Reloads once for this address and build, so an app that is too old gives way to the Update page.
 * The worker goes first: it may answer the reload with the saved page. What the person saved stays.
 */
export async function showUpdatePage() {
  // Named by hand: the Workers tests read this file without the page's own types.
  const { location, navigator } = globalThis as unknown as {
    location: { href: string; reload(): void };
    navigator: {
      userAgent: string;
      serviceWorker?: {
        getRegistration(): Promise<
          { unregister(): Promise<unknown> } | undefined
        >;
      };
    };
  };
  try {
    const build = nativeClient(navigator.userAgent)?.build ?? 0;
    const key = `sharpen-update-app:${build}:${location.href}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch {
    return;
  }
  try {
    await (await navigator.serviceWorker?.getRegistration())?.unregister();
  } catch {
    // Without a worker to remove, the reload goes to the network anyway.
  }
  location.reload();
}
