import { HMO_LABELS, NEIGHBORHOOD_LABELS, PLACE_CATEGORY_LABELS, type Place } from "@/types/places";
import { kidsTypeOf } from "@/lib/apply-place-filters";
import { placeTypeLabel } from "@/lib/place-type";
import { displayTags, factLabel, placeFacts } from "@/lib/place-facts";

/**
 * Free-text search over everything a person can see about a place: name, address,
 * description, type / specialty, services and tags. Words may come in any order, and
 * hyphens, quotes, final letters and a leading ה don't matter ("גן נגבה" finds
 * "הגן ברחוב הנגבה").
 */

const FINALS: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/["'״׳`’]/g, "")
    .replace(/[^a-z0-9À-ɏЀ-ӿء-يא-ת]+/g, " ")
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    .trim();
}

/** A word and its forms without the attached ה / ו / ב / ל ("והגן" → "הגן", "גן"). */
function wordForms(word: string): string[] {
  const forms = [word];
  let w = word;
  while (w.length > 2 && "הובל".includes(w[0])) {
    w = w.slice(1);
    forms.push(w);
  }
  return forms;
}

interface SearchText {
  /** Name, address and description as written, for a plain "contains" match. */
  plain: string[];
  name: string[];
  all: string[];
}

const cache = new WeakMap<Place, SearchText>();

function searchTextOf(place: Place): SearchText {
  const hit = cache.get(place);
  if (hit) return hit;

  const a = (place.attributes ?? {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
  const texts = [
    place.name,
    place.address,
    place.description,
    PLACE_CATEGORY_LABELS[place.place_category],
    placeTypeLabel(place),
    place.place_category === "kids" ? kidsTypeOf(place) : null,
    typeof a.specialty === "string" ? a.specialty : null,
    ...list(a.services),
    ...list(a.chugim_types),
    ...list(a.workshop_types),
    ...placeFacts(place).map((f) => factLabel(f, place)),
    ...displayTags(place.review_tags, place),
    // Raw tags too: type words (עיסוי, רפלקסולוגיה) aren't shown as chips but people search them.
    ...(place.review_tags ?? []).filter((t) => !t.trim().startsWith("לא ")),
    ...(place.hmo ?? []).map((h) => HMO_LABELS[h]),
    place.neighborhood ? NEIGHBORHOOD_LABELS[place.neighborhood] : null,
  ];

  const words = (values: (string | null | undefined)[]) =>
    values.flatMap((v) => (v ? normalize(v).split(" ") : [])).flatMap(wordForms);

  const out: SearchText = {
    plain: [place.name, place.address, place.description].map((v) => (v ?? "").toLowerCase()),
    name: words([place.name]),
    all: words(texts),
  };
  cache.set(place, out);
  return out;
}

/** Every typed word has to start some word; a leading ה in the typed word is optional. */
function wordsMatch(words: string[], query: string): boolean {
  const tokens = normalize(query).split(" ").filter(Boolean);
  if (!tokens.length) return false;
  return tokens.every((token) => {
    const bare = token.length > 2 && token.startsWith("ה") ? token.slice(1) : token;
    return words.some((w) => w.startsWith(token) || w.startsWith(bare));
  });
}

export function placeMatchesSearch(place: Place, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const text = searchTextOf(place);
  return text.plain.some((v) => v.includes(q)) || wordsMatch(text.all, query);
}

/** The matches: names containing the typed phrase first, then other name matches, then the rest. */
export function searchPlacesByText(places: Place[], query: string): Place[] {
  const q = query.trim().toLowerCase();
  if (!q) return places;
  const phrase = normalize(query);
  const ranks: Place[][] = [[], [], []];
  for (const place of places) {
    if (!placeMatchesSearch(place, query)) continue;
    const text = searchTextOf(place);
    const exact = text.plain[0].includes(q) || (phrase !== "" && normalize(place.name).includes(phrase));
    ranks[exact ? 0 : wordsMatch(text.name, query) ? 1 : 2].push(place);
  }
  return ranks.flat();
}
