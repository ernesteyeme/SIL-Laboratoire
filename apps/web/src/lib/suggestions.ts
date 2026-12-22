/** Sans accents ni majuscules, un caractère pour un caractère : les positions restent celles du texte d'origine. */
function fold(text: string): string {
  return Array.from(text.normalize('NFC'), (c) => {
    const f = c.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    return f.length === c.length ? f : c;
  }).join('');
}

const wordsOf = (query: string) => fold(query).split(/\s+/).filter(Boolean);

const startsWord = (text: string, word: string) => {
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    if (i === 0 || !/[\p{L}\p{N}]/u.test(text[i - 1]!)) return true;
  }
  return false;
};

/**
 * Choix correspondant à la saisie, du plus probable au moins probable : libellé qui commence par la saisie,
 * puis mots qui commencent par elle, puis simple présence. Tous les mots tapés doivent être trouvés, dans n'importe quel ordre.
 */
export function suggest<T extends { label: string }>(options: T[], query: string): T[] {
  const words = wordsOf(query);
  if (words.length === 0) return options;
  const phrase = words.join(' ');
  return options
    .map((option, index) => {
      const text = fold(option.label);
      if (!words.every((w) => text.includes(w))) return null;
      const rank = text.startsWith(phrase) ? 0 : words.every((w) => startsWord(text, w)) ? 1 : 2;
      return { option, index, rank };
    })
    .filter((x) => x !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((x) => x.option);
}

/** Découpe un libellé pour mettre en évidence les lettres tapées. */
export function highlight(label: string, query: string): { text: string; match: boolean }[] {
  const source = label.normalize('NFC');
  const text = fold(source);
  const marks = new Array<boolean>(source.length).fill(false);
  for (const word of wordsOf(query)) {
    const at = text.indexOf(word);
    if (at >= 0) marks.fill(true, at, at + word.length);
  }
  const parts: { text: string; match: boolean }[] = [];
  for (let i = 0; i < source.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.match === marks[i]) last.text += source[i];
    else parts.push({ text: source[i]!, match: marks[i]! });
  }
  return parts;
}
