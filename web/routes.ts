// Route paths and matching options, kept free of component imports so tests can load them cheaply.
export const routePaths = {
  scan: "/apps/sharpening",
  labelScan: "/s/$code",
} as const;

export const labelScanCaseSensitive = false;
