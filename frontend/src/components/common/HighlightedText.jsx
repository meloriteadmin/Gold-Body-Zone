/**
 * Highlights matched search query terms inside a text string using orange styling.
 * Case-insensitive and supports single or multiple space-separated words.
 */
export function HighlightedText({ text, query }) {
  const source = String(text ?? '');
  const trimmed = String(query ?? '')
    .trim()
    .replace(/\s+/g, ' ');

  if (!source || !trimmed) {
    return source;
  }

  const terms = [...new Set(
    trimmed
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .split(' ')
      .filter(Boolean)
  )].sort((a, b) => b.length - a.length);

  if (terms.length === 0) {
    return source;
  }

  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // For 1 char terms, only highlight at word start so we never highlight mid-word letters.
  const pattern = escaped
    .map((term, idx) => (terms[idx].length === 1 ? `\\b${term}` : term))
    .join('|');
  const regex = new RegExp(`(${pattern})`, 'gi');

  const parts = source.split(regex);
  if (parts.length === 1) return source;

  return parts.map((part, index) => {
    const isMatch = index % 2 === 1;
    if (!isMatch) return part;
    return (
      <mark
        key={`${part}-${index}`}
        className="rounded bg-[#F15A24]/20 px-0.5 text-[#fb784b]"
      >
        {part}
      </mark>
    );
  });
}
