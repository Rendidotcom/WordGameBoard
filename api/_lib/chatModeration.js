const MAX_CHAT_LENGTH = 240;

const LEET_MAP = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b",
  "@": "a",
  "$": "s",
  "!": "i",
};

const LINK_PATTERNS = [
  /\b(?:https?|ftp|wss?):\/\/\S+/i,
  /\b(?:javascript|data):/i,
  /\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+/i,
  /\b(?:discord\.gg|discord\.com\/invite|t\.me|telegram\.me|wa\.me|chat\.whatsapp\.com|bit\.ly|tinyurl\.com|linktr\.ee|s\.id|shorturl\.at)\b/i,
  /\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|net|org|id|co\.id|my\.id|ac\.id|sch\.id|go\.id|xyz|io|gg|me|ly|tv|info|biz|site|online|app|dev|club|link|click|top|live|xxx|porn|sex|vip|shop|store|pro|cc|ru|tk|cn|uk|us|de|jp)\b/i,
  /\b[a-z0-9-]{2,}\s*(?:\[\s*(?:dot|\.)\s*\]|\(\s*(?:dot|\.)\s*\)|\s+dot\s+)\s*(?:com|net|org|id|xyz|io|gg|me|ly|online|site)\b/i,
  /\bhxxps?\b/i,
  /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b/,
];

// Explicit pornography, adult, and NSFW terms (exact-token or unambiguous root)
const PORN_EXACT_TOKENS = new Set([
  "bokep", "porno", "porn", "pornhub", "xvideos", "xnxx", "onlyfans", "hentai", "jav",
  "bugil", "telanjang", "mesum", "cabul", "ngewe", "ngentot", "entot", "colmek", "coli",
  "onani", "masturbasi", "masturbate", "memek", "kontol", "pepek", "puki", "titit",
  "penis", "vagina", "klitoris", "toket", "tetek", "payudara", "puting", "sange",
  "horny", "boobs", "tits", "tit", "pussy", "dick", "cock", "blowjob", "handjob",
  "dildo", "vibrator", "cum", "cumshot", "orgasm", "orgasme", "nsfw", "vcs",
  "openbo", "michat", "seks", "sex", "sexual", "nude", "nudes", "naked",
  "erotis", "erotic", "xxx", "milf", "fetish", "brazzers", "redtube", "youporn",
  "beeg", "xnxxcom", "xhamster", "chaturbate", "stripchat", "camgirl",
]);

const PORN_SUBSTRING_ROOTS = [
  "bokep", "porno", "pornhub", "xvideos", "xnxx", "onlyfans", "hentai",
  "ngentot", "colmek", "masturbas", "masturbat", "memek", "kontol", "blowjob",
  "handjob", "cumshot", "openbo", "brazzers", "xhamster", "chaturbate",
];

// Harsh profanity, insults, and slurs across Indonesian, Sundanese, and English
const PROFANITY_EXACT_TOKENS = new Set([
  "anjing", "anjir", "anjay", "anjink", "anying", "babi", "bangsat", "bangke",
  "bajingan", "brengsek", "kampret", "keparat", "sialan", "tai", "taik", "tae",
  "jancok", "jancuk", "cuk", "cok", "asu", "goblok", "goblog", "tolol", "bego",
  "bodoh", "idiot", "dungu", "oon", "pekok", "kunyuk", "monyet", "setan", "iblis",
  "bedebah", "biadab", "laknat", "bacot", "bacod", "cocot", "bungul", "perek",
  "lonte", "pelacur", "jalang", "sundal", "bencong", "banci", "belegug", "koplok",
  "kehed", "bagong", "kojor", "modar",
  "fuck", "fucker", "fucking", "motherfucker", "fuk", "fck", "shit", "bullshit",
  "shyt", "bitch", "bitches", "asshole", "bastard", "cunt", "slut", "whore",
  "faggot", "fag", "retard", "nigger", "nigga", "dickhead", "motherfuker",
  "kys", "motherfucking", "jackass", "dipshit",
]);

const PROFANITY_SUBSTRING_ROOTS = [
  "anjing", "anying", "bangsat", "bajingan", "brengsek", "kampret", "jancok",
  "jancuk", "goblok", "goblog", "belegug", "pelacur", "motherfuck", "fuck",
  "bullshit", "asshole", "nigger", "faggot",
];

const SPACED_OBFUSCATION_REGEX = /\b([a-z0-9@!$])(?:\s+([a-z0-9@!$])){2,}\b/gi;

function normalizeLeetToken(token) {
  let out = "";
  for (const ch of token.toLowerCase()) {
    out += LEET_MAP[ch] ?? ch;
  }
  return out.replace(/[^a-z]/g, "");
}

function collapseRepeats(word) {
  return word.replace(/(.)\1+/g, "$1");
}

function buildSearchForms(cleanedText) {
  const tokens = new Set();
  const rawParts = cleanedText.split(/\s+/).filter(Boolean);

  for (const part of rawParts) {
    const plain = part.toLowerCase().replace(/[^a-z0-9@!$]/g, "");
    if (!plain) continue;
    const leet = normalizeLeetToken(part);
    const collapsed = collapseRepeats(leet);
    if (plain.replace(/[^a-z]/g, "")) tokens.add(plain.replace(/[^a-z]/g, ""));
    if (leet) tokens.add(leet);
    if (collapsed) tokens.add(collapsed);

    // Split hyphen/dot/underscore subparts cleanly as well
    for (const sub of part.split(/[^a-zA-Z0-9@!$]+/)) {
      const subLeet = normalizeLeetToken(sub);
      if (subLeet) {
        tokens.add(subLeet);
        tokens.add(collapseRepeats(subLeet));
      }
    }
  }

  // Catch spaced-out obfuscations like "b o k e p" or "f u c k"
  const spacedMatches = cleanedText.match(SPACED_OBFUSCATION_REGEX) ?? [];
  for (const spaced of spacedMatches) {
    const joined = normalizeLeetToken(spaced.replace(/\s+/g, ""));
    if (joined) {
      tokens.add(joined);
      tokens.add(collapseRepeats(joined));
    }
  }

  return [...tokens];
}

export function moderateChatMessage(rawText) {
  if (typeof rawText !== "string") {
    return { ok: false, reason: "invalid", error: "Pesan chat tidak valid." };
  }

  const cleaned = rawText.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  if (!cleaned) {
    return { ok: false, reason: "empty", error: "Pesan chat tidak boleh kosong." };
  }
  if (cleaned.length > MAX_CHAT_LENGTH) {
    return {
      ok: false,
      reason: "too_long",
      error: `Pesan terlalu panjang (maksimal ${MAX_CHAT_LENGTH} karakter).`,
    };
  }

  for (const pattern of LINK_PATTERNS) {
    if (pattern.test(cleaned)) {
      return {
        ok: false,
        reason: "link",
        error: "Dilarang mengirim tautan, URL, atau alamat situs web di chat.",
      };
    }
  }

  if (/\bopen\s+bo\b/i.test(cleaned) || /\bkill\s+yourself\b/i.test(cleaned) || /\bsuck\s+my\b/i.test(cleaned)) {
    const isKill = /\bkill\s+yourself\b/i.test(cleaned);
    return {
      ok: false,
      reason: isKill ? "profanity" : "pornography",
      error: isKill
        ? "Pesan mengandung bahasa kasar atau tidak pantas. Gunakan bahasa yang sopan."
        : "Pesan mengandung konten dewasa/pornografi yang tidak diizinkan.",
    };
  }

  const forms = buildSearchForms(cleaned);

  for (const form of forms) {
    if (
      PORN_EXACT_TOKENS.has(form) ||
      PORN_SUBSTRING_ROOTS.some((root) => form.includes(root))
    ) {
      return {
        ok: false,
        reason: "pornography",
        error: "Pesan mengandung konten dewasa/pornografi yang tidak diizinkan.",
      };
    }
  }

  for (const form of forms) {
    if (
      PROFANITY_EXACT_TOKENS.has(form) ||
      PROFANITY_SUBSTRING_ROOTS.some((root) => form.includes(root))
    ) {
      return {
        ok: false,
        reason: "profanity",
        error: "Pesan mengandung bahasa kasar atau tidak pantas. Gunakan bahasa yang sopan.",
      };
    }
  }

  return { ok: true, text: cleaned };
}
