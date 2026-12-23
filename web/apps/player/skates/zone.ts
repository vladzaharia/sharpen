/** Without a read of the shop, the server's zone as last known, else the device's. */
export const unreadZone = (
  server: string | undefined,
  device: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
) => server ?? device;
