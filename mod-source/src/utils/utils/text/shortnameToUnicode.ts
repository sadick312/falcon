import EMOJI_SHORTNAMES, { EMOJI_TOKENS } from "@utils/text/emojiShortnames";

// Same output as emojione 4.5.0 shortnameToUnicode (ascii off) without bundling its ~650 KB (tests/verify.mjs #54 checks parity).
// Lightweight regex matches HTML tags (left untouched) or any :shortname: token and looks up primary names in O(1).
const SHORTNAME_REGEX = /<object[^>]*>.*?<\/object>|<span[^>]*>.*?<\/span>|<(?:object|embed|svg|img|div|span|p|a)[^>]*>|(:[a-z0-9_+-]+:)/gi;
let initialized = false;
const unicodeByName = new Map<string, string>();

function decodeShortnames(): string {
    let raw = EMOJI_SHORTNAMES;
    for (let i = EMOJI_TOKENS.length - 1; i >= 0; i--) {
        raw = raw.split(EMOJI_TOKENS[i][0]).join(EMOJI_TOKENS[i][1]);
    }
    return raw;
}

function initTable() {
    initialized = true;
    const rows = decodeShortnames().split("\n");
    for (let i = 0, len = rows.length; i < len; i++) {
        const row = rows[i];
        if (!row) continue;
        const firstSpace = row.indexOf(" ");
        if (firstSpace <= 0) continue;
        const primary = row.slice(0, firstSpace);
        const secondSpace = row.indexOf(" ", firstSpace + 1);
        const codepoints = secondSpace === -1 ? row.slice(firstSpace + 1) : row.slice(firstSpace + 1, secondSpace);
        const parts = codepoints.split("-");
        const nums = new Array<number>(parts.length);
        for (let j = 0; j < parts.length; j++) nums[j] = parseInt(parts[j], 16);
        unicodeByName.set(`:${primary}:`, String.fromCodePoint(...nums));
    }
}

export default function shortnameToUnicode(str: string): string {
    if (str.indexOf(":") === -1) return str;
    // built on the first chat message containing ':', not at load
    if (!initialized) initTable();

    SHORTNAME_REGEX.lastIndex = 0;
    let out = "";
    let lastPos = 0;
    let match: RegExpExecArray | null;

    while ((match = SHORTNAME_REGEX.exec(str)) !== null) {
        const token = match[1];
        if (!token) continue;
        const replacement = unicodeByName.get(token);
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
