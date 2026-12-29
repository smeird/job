/** Suppresses common advert boilerplate when looking for wording to double-check. */
const filler = new Set(
  `a an and are as at be by for from has have how in is it of on or our so the to us we who with you your yours about across after all also any apply application applicants applying being benefits both can candidate candidates career company day days description during each employer employment experience experienced excellent first full good great help here including into its job join key looking more must need new offer opportunity other part position provide required requirements role roles salary should skills some strong successful team than that their them there these they this through time using want well what when where which while will work working would years`.split(
    ' ',
  ),
);

/** Splits ordinary words and technical names without treating Java as part of JavaScript. */
function terms(text: string): string[] {
  return text.normalize('NFKC').match(/\.?[\p{L}][\p{L}\p{N}]*(?:[.-][\p{L}\p{N}]+)*(?:\+\+|#)?/gu) || [];
}

/** Reports literal overlaps and advert-only words separately without inferring qualifications or a fit score. */
export function jobTerms(cv: string, advert: string): { shared: string[]; advertOnly: string[] } {
  const words = new Map<string, { label: string; count: number }>();
  for (const term of terms(advert)) {
    const key = term.toLowerCase();
    if (
      filler.has(key) ||
      key.length < 2 ||
      key.length > 36 ||
      (key.length === 2 && term !== term.toUpperCase() && !key.endsWith('#'))
    )
      continue;
    const entry = words.get(key);
    if (entry) entry.count += 1;
    else words.set(key, { label: term, count: 1 });
  }
  const found = new Set<string>();
  for (const term of terms(cv)) {
    const key = term.toLowerCase();
    if (words.has(key)) found.add(key);
  }
  const shared: string[] = [];
  const advertOnly: string[] = [];
  // Favour repeated phrases, breaking ties by their first appearance in the advert.
  for (const [key, word] of [...words].sort((a, b) => b[1].count - a[1].count)) {
    const bucket = found.has(key) ? shared : advertOnly;
    if (bucket.length < 8) bucket.push(word.label);
  }
  return { shared, advertOnly };
}

/** Finds lines unique to one version in linear time, ignoring reordering and extra spaces but counting duplicates. */
export function changedLines(original: string, edited: string): { text: string; changed: boolean }[] {
  const counts = new Map<string, number>();
  for (const line of original.split(/\r?\n/)) {
    const key = line.trim().replace(/\s+/g, ' ');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return edited.split(/\r?\n/).map((text) => {
    const key = text.trim().replace(/\s+/g, ' ');
    const count = counts.get(key) || 0;
    if (count) counts.set(key, count - 1);
    return { text, changed: Boolean(key && !count) };
  });
}
