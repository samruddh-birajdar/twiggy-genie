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
    assert.deepEqual(parts, ["Try  Pav"]);
    renderReply(bubble, "Try ** Pav Bhaji ** for *₹173*\n<img onerror=x>");
    assert.deepEqual(parts, [
      "Try ",
      { tag: "strong", textContent: "Pav Bhaji" },
      " for ",
      { tag: "em", textContent: "₹173" },
      "\n<img onerror=x>",
    ]);
    renderReply(bubble, "2 × ₹143 **");
    assert.deepEqual(parts, ["2 × ₹143 "]);
    const list = "### Picks\n* **Pav Bhaji** for *₹143*\n- \\*\\*Dosa\\*\\*";
    for (let end = 1; end <= list.length; end++) {
      renderReply(bubble, list.slice(0, end));
      const shown = parts.map((p) => p.textContent ?? p).join("");
      assert.ok(!shown.includes("*"));
      if (end === list.length)
        assert.equal(shown, "Picks\n• Pav Bhaji for ₹143\n• Dosa");
    }
  } finally {
    delete globalThis.document;
  }
});
