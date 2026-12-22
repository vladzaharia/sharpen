// The way out: shipped in place of worker.ts, it deletes every cache of the origin and removes itself.
const worker = self as unknown as {
  registration: ServiceWorkerRegistration;
  skipWaiting(): Promise<void>;
  addEventListener(
    type: "install" | "activate",
    on: (e: Event & { waitUntil(promise: Promise<unknown>): void }) => void,
  ): void;
};

worker.addEventListener("install", (event) =>
  event.waitUntil(worker.skipWaiting()),
);
worker.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) await caches.delete(name);
      await worker.registration.unregister();
    })(),
  ),
);
