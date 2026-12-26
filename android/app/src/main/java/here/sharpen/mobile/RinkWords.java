package here.sharpen.mobile;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** The rinks this phone knows, said as src/core/rink-words.ts says them. */
final class RinkWords {
    private RinkWords() {}

    private record Rink(Pattern named, String words) {}

    private static final Map<String, Rink> RINKS = new LinkedHashMap<>();

    static {
        rink("iceplex", "Iceplex", "^(?:kraken(?: community)? iceplex|kci|iceplex)(?: |$)");
        rink("kirkland", "Sno-King Kirkland", "^(?:(?:sno ?king(?: ice arenas?)? |sk )?kirkland)(?: |$)");
        rink("renton", "Sno-King Renton", "^(?:(?:sno ?king(?: ice arenas?)? |sk )?renton)(?: |$)");
        rink("snoqualmie", "Sno-King Snoqualmie", "^(?:(?:sno ?king(?: ice arenas?)? |sk )?snoqualmie)(?: |$)");
        rink("olympicview", "Olympicview", "^(?:olympic ?view(?: (?:ice )?arena)?|ova)(?: |$)");
        rink("lynnwood", "Lynnwood", "^(?:lynnwood(?: ice cent(?:er|re))?|lic)(?: |$)");
        rink("everett", "Everett, Community",
                "^(?:everett community(?: ice)?(?: rink)?|evt comm|everett (?:ice rink|community rink))(?: |$)");
        rink("angel", "Everett, Main", "^(?:angel of the winds(?: arena)?|everett main(?: rink| arena)?)(?: |$)|^angel$");
        rink("kent-valley", "Kent Valley", "^(?:kent valley|kvic)(?: |$)");
        rink("showare", "ShoWare", "^(?:accesso )?sho ?ware(?: |$)|^show$");
    }

    private static final Pattern EVERETT = Pattern.compile("^(?:everett|evt comm|angel of the winds(?: arena)?)(?: |$)");
    private static final Pattern MAIN = Pattern.compile("\\bmain (?:arena|rink|ice)\\b|^main$");
    private static final Pattern COMMUNITY = Pattern.compile("\\b(?:evt comm|community (?:ice )?rink|community ice)\\b");
    private static final Pattern SHEET = Pattern.compile("[\\s,]+(?=(?:rink|sheet|pad) (?:\\d+|[a-d])$)",
            Pattern.CASE_INSENSITIVE);

    private static void rink(String id, String words, String pattern) {
        RINKS.put(id, new Rink(Pattern.compile(pattern), words));
    }

    private static String key(String text) {
        return text.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", " ").trim();
    }

    private static String guide(String place) {
        if (place == null || place.trim().isEmpty()) return null;
        String name = key(place);
        if (EVERETT.matcher(name).find()) {
            String ice = key(place.substring(place.lastIndexOf(',') + 1));
            if (MAIN.matcher(ice).find()) return "angel";
            if (COMMUNITY.matcher(ice).find()) return "everett";
            if (ice.matches(".*\\bangel\\b.*")) return "angel";
        }
        if (name.equals("kraken")) return "iceplex";
        for (Map.Entry<String, Rink> rink : RINKS.entrySet()) {
            if (rink.getValue().named().matcher(name).find()) return rink.getKey();
        }
        return null;
    }

    private static boolean has(String name, String pattern) {
        return Pattern.compile(pattern).matcher(name).find();
    }

    private static String sheet(String id, String place) {
        String name = key(place);
        return switch (id) {
            case "iceplex" -> has(name, "\\b(?:rink 1|starbucks|star)\\b") ? "Rink 1"
                    : has(name, "\\b(?:rink 2|smartsheet|smrt)\\b") ? "Rink 2"
                    : has(name, "\\b(?:rink 3|vmfh|virginia mason)\\b") ? "Rink 3" : "";
            case "snoqualmie" -> name.equals("a") || has(name, "\\b(?:rink|ice|snoqualmie|sheet) a\\b") ? "Rink A"
                    : name.equals("b") || has(name, "\\b(?:rink|ice|snoqualmie|sheet) b\\b") ? "Rink B" : "";
            case "renton" -> has(name, "\\blarge\\b") ? "Large Ice" : has(name, "\\bsmall\\b") ? "Small Ice" : "";
            default -> "";
        };
    }

    /** A place in as few words as tell it from every other. */
    static String place(String place) {
        String id = guide(place);
        if (id == null) return SHEET.matcher(place.trim()).replaceFirst(", ");
        String sheet = sheet(id, place);
        String words = RINKS.get(id).words();
        return sheet.isEmpty() ? words : words + ", " + sheet;
    }

    /** Where someone told to go to {@code from} goes now, only for a rink on our list. */
    static String moved(String place, String from) {
        String id = guide(place);
        if (id == null) return null;
        String words = place(place);
        String old = place(from);
        if (words.equals(old)) return null;
        String sheet = sheet(id, place);
        return !sheet.isEmpty() && id.equals(guide(from)) ? sheet : words;
    }

    /** The rink left behind, said as shortly as the new one. */
    static String former(String moved, String from) {
        String old = place(from);
        Pattern sheets = Pattern.compile("Rink [0-9A-D]|Large Ice|Small Ice");
        var match = sheets.matcher(old);
        if (sheets.matcher(moved).matches() && match.find()) return match.group();
        return shorten(old);
    }

    /** A long rink name loses the words that don't tell rinks apart. */
    static String shorten(String name) {
        for (String word : new String[]{"Community ", "Ice ", "Center ", "Arena "}) {
            if (name.length() > 24) name = name.replace(word, "");
        }
        return name;
    }
}
