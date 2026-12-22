import test from "node:test";
import assert from "node:assert/strict";
import { renderReply } from "./public/reply.js";
test("streamed emphasis stays text-safe and preserves line breaks", () => {
  globalThis.document = { createElement: (tag) => ({ tag }) };
  try {
    let parts;
    const bubble = {
      replaceChildren(...nodes) {
        parts = nodes;
      },
    };
    renderReply(bubble, "Try ** Pav");
    assert.deepEqual(parts, ["Try ** Pav"]);
    renderReply(bubble, "Try ** Pav Bhaji ** for *₹173*\n<img onerror=x>");
    assert.deepEqual(parts, [
      "Try ",
      { tag: "strong", textContent: "Pav Bhaji" },
      " for ",
      { tag: "em", textContent: "₹173" },
      "\n<img onerror=x>",
    ]);
    renderReply(bubble, "2 × ₹143 **");
    assert.deepEqual(parts, ["2 × ₹143 **"]);
  } finally {
    delete globalThis.document;
  }
});
