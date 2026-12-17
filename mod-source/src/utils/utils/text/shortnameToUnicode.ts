import EMOJI_SHORTNAMES, { EMOJI_TOKENS } from "@utils/text/emojiShortnames";

// Same output as emojione 4.5.0 shortnameToUnicode (ascii off) without bundling its ~650 KB (tests/verify.mjs #54 checks parity).
// Lightweight regex matches HTML tags (left untouched) or any :shortname: token and looks up primary names in O(1).
const SHORTNAME_REGEX = /<object[^>]*>.*?<\/object>|<span[^>]*>.*?<\/span>|<(?:object|embed|svg|img|div|span|p|a)[^>]*>|(:[a-z0-9_+-]+:)/gi;
let rows = "";
const unicodeByName = new Map<string, number | string>();

function decodeShortnames(): string {
    // Tokens are outside the row alphabet and expand to plain text, so one pass replaces all of them.
    const tokens = Object.fromEntries(EMOJI_TOKENS);
    return EMOJI_SHORTNAMES.replace(/[^a-z0-9_+ \n-]/g, ch => tokens[ch] ?? ch);
}

function initTable() {
    // Index the hex offsets so only names actually used in chat need code point conversion.
    rows = decodeShortnames() + "\n";
    for (let start = 0; start < rows.length; ) {
        const space = rows.indexOf(" ", start);
        if (space < 0) break; // malformed tail: stop instead of looping
        unicodeByName.set(`:${rows.slice(start, space)}:`, space + 1);
        start = rows.indexOf("\n", space) + 1;
    }
}

export default function shortnameToUnicode(str: string): string {
    if (str.indexOf(":") === -1) return str;
    // built on the first chat message containing ':', not at load
    if (!rows) initTable();

    SHORTNAME_REGEX.lastIndex = 0;
    let out = "";
    let lastPos = 0;
    let match: RegExpExecArray | null;

    while ((match = SHORTNAME_REGEX.exec(str)) !== null) {
        const token = match[1];
        if (!token) continue;
        let replacement = unicodeByName.get(token);
        if (typeof replacement === "number") {
            const parts = rows.slice(replacement, rows.indexOf("\n", replacement)).split("-");
            replacement = String.fromCodePoint(...parts.map(part => parseInt(part, 16)));
            unicodeByName.set(token, replacement);
        }
        if (replacement !== undefined) {
            out += str.slice(lastPos, match.index) + replacement;
            lastPos = match.index + token.length;
        } else {
            SHORTNAME_REGEX.lastIndex = match.index + token.length - 1;
        }
    }

    if (lastPos === 0) return str;
    return out + str.slice(lastPos);
}
