import EMOJI_SHORTNAMES from "@utils/text/emojiShortnames";

// Same output as emojione 4.5.0 shortnameToUnicode (ascii off) without bundling its ~650 KB (tests/verify.mjs #54 checks parity).
// Same regex as emojione: the HTML-tag alternatives are matched and left untouched, and alternate names are
// matched but not converted (emojione only converts `shortname in emojioneList`, which holds primary names only).
let shortnameRegex: RegExp | null = null;
const unicodeByName = new Map<string, string>();

function buildRegex() {
    const names: string[] = [];
    for (const row of EMOJI_SHORTNAMES.split("\n")) {
        const [primary, codepoints, ...alternates] = row.split(" ");
        unicodeByName.set(`:${primary}:`, String.fromCodePoint(...codepoints.split("-").map(hex => parseInt(hex, 16))));
        names.push(`:${primary}:`.replace(/[+]/g, "\\$&"));
        for (const alternate of alternates) names.push(`:${alternate}:`.replace(/[+]/g, "\\$&"));
    }

    return new RegExp("<object[^>]*>.*?<\/object>|<span[^>]*>.*?<\/span>|<(?:object|embed|svg|img|div|span|p|a)[^>]*>|(" + names.join("|") + ")", "gi");
}

export default function shortnameToUnicode(str: string): string {
    // built on the first chat message, not at load
    shortnameRegex ??= buildRegex();
    return str.replace(shortnameRegex, (match) => unicodeByName.get(match) ?? match);
}
