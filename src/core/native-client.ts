/** Shared navigation hint only. Sign-in always verifies a separate one-time proof. */
export function nativeClient(userAgent: string) {
  const match =
    / SharpenNative\/1 (iOS|Android) (Stride|Rally)(?: (direct|fdroid|play))?$/.exec(
      userAgent,
    );
  if (!match) return null;
  const [, platform, product, channel] = match;
  if ((platform === "Android") !== Boolean(channel)) return null;
  return { platform, product, channel };
}
