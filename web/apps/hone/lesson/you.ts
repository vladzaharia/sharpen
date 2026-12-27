// The letter A before one of these is a word, not the player.
export const article =
  /^A (?=(bank|catch|centered|clean|clear|controlled|fixed|full|gap|goalie|hard|late|long|loop|low|measured|moving|partner|pass|pickup|push|rebound|return|rigid|self|short|shot|small|soft|stationary|stiff|straight|successful|third|wide)\b)/;

/** What a player does, as it is said of one: "turns" is "turn" to the reader. */
const verb =
  /^(?:adjust|angl|spot|hop|leap|crouch|rotat|squar|kick|smother|poke|steal|scan|approach|arc|arriv|back|brak|call|carri|catch|chang|chip|coast|curl|glanc|load|rac|support|swing|trail|veer|check|clear|clos|collect|control|cover|cross|cushion|cut|delay|draw|drift|driv|drop|enter|fac|feed|find|finish|follow|forc|get|giv|glid|go|has|head|hear|hold|is|keep|lead|leav|lin|look|lose|let|lift|lower|mak|match|meet|miss|mov|need|open|pass|pick|plac|point|play|pull|push|reach|read|receiv|recover|releas|reset|retreat|retriev|return|roll|seal|secur|see|send|set|settl|shift|shoot|show|shuffl|skat|slid|slow|speed|stand|start|stay|steer|step|stop|sweep|switch|tak|tap|touch|track|trap|tri|turn|wait|watch)(?:es|s)?$/;
const odd: Record<string, string> = { is: "are", has: "have", goes: "go" };
function plain(word: string) {
  if (odd[word]) return odd[word];
  if (!word.endsWith("s") || !verb.test(word)) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  return word.replace(/(ch|sh|ss)es$|s$/, "$1");
}

/** A drill's words to the one who skates that letter: "B gets the puck and
 * turns" is "You get the puck and turn". */
export function asYou(text: string, id: string) {
  const name = new RegExp(`\\b${id}\\b`);
  return text.replace(/[^.!?]+[.!?]*/g, (sentence) => {
    // "A, bend wide" speaks to one of them.
    const called = new RegExp(`^(\\s*)${id}, (\\p{L})(?=\\p{L}* )`, "u");
    if (called.test(sentence))
      return sentence.replace(
        called,
        (_, room: string, first: string) => room + first.toUpperCase(),
      );
    const told = asked(sentence, id);
    if (told) return told;
    let out = "";
    let rest = sentence;
    let first = true;
    for (let at = name.exec(rest); at; at = name.exec(rest)) {
      const start = at.index;
      if (id === "A" && article.test(rest.slice(start))) {
        out += rest.slice(0, start + 1);
        rest = rest.slice(start + 1);
        first = false;
        continue;
      }
      const before = rest.slice(0, start);
      const after = rest.slice(start + id.length);
      const own = /^[’']s\b/.test(after);
      const opens = first && /^[\s“]*$/.test(out + before);
      const you = own ? "our" : "ou";
      out += `${before}${opens ? "Y" : "y"}${you}`;
      rest = own ? after.slice(2) : does(after);
      first = false;
    }
    return out + rest;
  });
}

/** What one is told to do with a player is what that player does. */
function asked(sentence: string, id: string) {
  const [, room = "", act = "", rest = ""] =
    new RegExp(`^(\\s*)(Keep|Start|Wait for) ${id} ((?:in|above|to) .*)$`).exec(
      sentence,
    ) ?? [];
  if (act === "Keep") return `${room}Stay ${rest}`;
  if (act === "Start") return `${room}Start ${rest}`;
  return act && `${room}${rest.charAt(3).toUpperCase()}${rest.slice(4)}`;
}

/** The words after "you", up to where somebody else takes over. */
function does(after: string) {
  const next = /^( (?:(?:already|still|then|only|slowly) )?)(\p{L}+)/u.exec(
    after,
  );
  if (!next || plain(next[2] ?? "") === next[2]) return after;
  const end = after.search(
    /[;:]| (?:as|while|when|so|who|where) | (?:until|before|after|if|once) (?=[A-Z])/,
  );
  const clause = end < 0 ? after : after.slice(0, end);
  return (
    clause
      .replace(
        /^( (?:(?:already|still|then|only|slowly) )?)(\p{L}+)/u,
        (_, gap: string, word: string) => gap + plain(word),
      )
      .replace(
        /((?:,| and| then| but| or) (?:then |still )?)(\p{Ll}+)(?=[ .]|$)/gu,
        (_, gap: string, word: string) => gap + plain(word),
      ) + after.slice(clause.length)
  );
}
