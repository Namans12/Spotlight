import rules from "../shared/calendar-guard.json" with { type: "json" };

// Twin of lib_py/calendar_guard.py, which applies the same rules on the way in.
// This half covers rows stored before a rule existed.
const PHONE = /\+?\d(?:[\s().\-–—]*\d){9,}/;
const ABUSIVE = new Set(rules.abusiveWords.map((word) => word.normalize("NFKC")));
const BLOCKED: Record<string, number[]> = rules.blocked;

/** Letters, marks and digits. A \b pattern splits Devanagari at its vowel signs. */
function words(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
}

/** True for a listing the calendar must never show. `established` means the
 *  film has an IMDb id and a production company. */
export function isWithheld(title: string | null, mediaType: string | null, tmdbId: number | null, established = false): boolean {
  if (tmdbId != null && BLOCKED[mediaType ?? ""]?.includes(tmdbId)) return true;
  const text = title ?? "";
  if (rules.spamMarks.some((mark) => text.includes(mark)) || PHONE.test(text)) return true;
  const found = words(text);
  const spaced = ` ${found.join(" ")} `;
  if (rules.spamPhrases.some((phrase) => spaced.includes(` ${phrase} `))) return true;
  return !established && found.some((word) => ABUSIVE.has(word));
}
