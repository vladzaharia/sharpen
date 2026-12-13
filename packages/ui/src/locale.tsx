import { DirectionProvider } from "@base-ui/react/direction-provider";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { useHydrated } from "./browser-environment.js";
import { defaultZone } from "./date-values.js";

export type LocaleSettings = {
  locale: string;
  direction: "ltr" | "rtl";
  timeZone: string;
};

const settings = createContext<LocaleSettings>({
  locale: "en-US",
  direction: "ltr",
  timeZone: defaultZone,
});
export function useLocale() {
  return useContext(settings);
}

function directionOf(locale: string): LocaleSettings["direction"] {
  type Info = { direction: "ltr" | "rtl" };
  const id = new Intl.Locale(locale) as Intl.Locale & {
    getTextInfo?: () => Info;
    textInfo?: Info;
  };
  const direction = id.getTextInfo?.().direction ?? id.textInfo?.direction;
  if (direction) return direction;
  // Older engines expose script maximization but lack getTextInfo.
  return /^(Arab|Hebr|Thaa|Syrc|Nkoo|Adlm|Rohg|Samr|Mand)$/.test(
    id.maximize().script ?? "",
  )
    ? "rtl"
    : "ltr";
}

export function LocaleProvider({
  children,
  locale,
  timeZone,
  direction,
}: Partial<LocaleSettings> & { children: ReactNode }) {
  const parent = useLocale();
  const scope = useMemo<LocaleSettings>(() => {
    const language =
      locale === undefined ? parent.locale : new Intl.Locale(locale).toString();
    return {
      locale: language,
      direction:
        direction ??
        (language === parent.locale ? parent.direction : directionOf(language)),
      timeZone: timeZone ?? parent.timeZone,
    };
  }, [locale, timeZone, direction, parent]);
  return (
    <settings.Provider value={scope}>
      <DirectionProvider direction={scope.direction}>
        <div className="ui-locale" lang={scope.locale} dir={scope.direction}>
          {children}
        </div>
      </DirectionProvider>
    </settings.Provider>
  );
}

export function FormatNumber({
  value,
  options,
}: {
  value: number | bigint;
  options?: Intl.NumberFormatOptions;
}) {
  const { locale } = useLocale();
  const formatter = useMemo(
    () => new Intl.NumberFormat(locale, options),
    [locale, options],
  );
  return <bdi>{formatter.format(value)}</bdi>;
}

const decimal = [
  "byte",
  "kilobyte",
  "megabyte",
  "gigabyte",
  "terabyte",
  "petabyte",
];
const binary = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];

export function FormatBytes({
  value,
  binary: baseTwo = false,
  digits = 1,
}: {
  value: number;
  binary?: boolean;
  digits?: number;
}) {
  const { locale } = useLocale();
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError("Use a nonnegative byte count.");
  if (!Number.isInteger(digits) || digits < 0 || digits > 6)
    throw new RangeError("Use 0 to 6 decimal places.");
  const base = baseTwo ? 1024 : 1000;
  let amount = value;
  let unit = 0;
  while (unit < decimal.length - 1 && Number(amount.toFixed(digits)) >= base) {
    unit++;
    amount /= base;
  }
  const plain = baseTwo && unit !== 0;
  const format = new Intl.NumberFormat(locale, {
    maximumFractionDigits: digits,
    ...(plain
      ? {}
      : { style: "unit", unit: decimal[unit], unitDisplay: "short" }),
  });
  return (
    <bdi>
      {format.format(amount)}
      {plain ? `\u00a0${binary[unit]}` : null}
    </bdi>
  );
}

// ICU versions disagree on punctuation, even for identical locale and zone.
// The server and the first hydration render share an unambiguous local stamp.
function stamp(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    calendar: "iso8601",
    numberingSystem: "latn",
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const fields = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${fields.year}-${fields.month}-${fields.day} ${fields.hour}:${fields.minute}`;
}

export function FormatDate({
  at,
  options,
  timeZone,
  fallback,
}: {
  at: number;
  options?: Omit<Intl.DateTimeFormatOptions, "timeZone">;
  timeZone?: string;
  fallback?: string;
}) {
  const locale = useLocale();
  const hydrated = useHydrated();
  const date = new Date(at * 1000);
  const formatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale.locale, {
        ...(options ?? { dateStyle: "medium", timeStyle: "short" }),
        timeZone: timeZone ?? locale.timeZone,
      }),
    [locale, options, timeZone],
  );
  return (
    <time dateTime={date.toISOString()}>
      <bdi className="ui-local-date">
        {hydrated
          ? formatter.format(date)
          : (fallback ?? stamp(date, timeZone ?? locale.timeZone))}
      </bdi>
    </time>
  );
}
