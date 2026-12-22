// Only create emphasis elements. Everything else, including HTML, stays text.
export function renderReply(element, text) {
  const parts = [];
  let offset = 0;
  for (const match of text.matchAll(/(\*\*|\*)([^*\n]+?)\1/g)) {
    const [span, marker, body] = match;
    if (!body.trim()) continue;
    const emphasis = document.createElement(marker === "**" ? "strong" : "em");
    emphasis.textContent = body.trim();
    parts.push(text.slice(offset, match.index), emphasis);
    offset = match.index + span.length;
  }
  element.replaceChildren(...parts, text.slice(offset));
}
