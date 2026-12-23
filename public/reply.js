// Reparse the accumulated stream. Incomplete delimiters never reach the screen.
export function renderReply(element, raw) {
  const text = raw
    .replace(/\\([*_])/g, "$1")
    .replace(/^\s{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*[-+*][ \t]+(?=\S)/gm, "• ")
    .replace(/\x60+/g, "");
  const clean = (value) => value.replace(/\*+|_{2,}/g, "");
  const parts = [];
  let offset = 0;
  for (const match of text.matchAll(/(\*{1,3}|__)([^*\n]+?)\1/g)) {
    const [span, marker, body] = match;
    if (!body.trim()) continue;
    const emphasis = document.createElement(
      marker.length > 1 ? "strong" : "em",
    );
    emphasis.textContent = clean(body.trim());
    parts.push(clean(text.slice(offset, match.index)), emphasis);
    offset = match.index + span.length;
  }
  element.replaceChildren(...parts, clean(text.slice(offset)));
}
