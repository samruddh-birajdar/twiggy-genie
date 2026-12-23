import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import app, { db } from "./server.ts";
import { cookie } from "./auth.ts";

test(
  "Groq outages, partial tool calls and recovery leave checkout under user control",
  { skip: !db },
  async (t) => {
    let mode, attempts;
    const mock = createServer(async (req, res) => {
      for await (const chunk of req) {
      }
      attempts++;
      if (typeof mode === "number" || (mode === "retry" && attempts === 1)) {
        res.writeHead(typeof mode === "number" ? mode : 503, {
          "content-type": "application/json",
          "retry-after": "0.01",
        });
        return res.end(JSON.stringify({ error: { message: "temporary" } }));
      }
      res.setHeader("content-type", "text/event-stream");
      const event = (delta, finish_reason = null) =>
        res.write(
          "data: " +
            JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) +
            "\n\n",
        );
      if (mode === "retry")
        event({ content: "Which dish would you like?" }, "stop");
      else {
        const name = mode === "forged" ? "place_order" : "add_to_cart";
        const args =
          mode === "invalid"
            ? "{"
            : JSON.stringify({ dishId: "D0101", quantity: 1 });
        event({
          tool_calls: [
            {
              index: 0,
              id: "x",
              type: "function",
              function: { name, arguments: args },
            },
          ],
        });
        if (mode !== "partial")
          event({}, mode === "length" ? "length" : "tool_calls");
      }
      res.end("data: [DONE]\n\n");
    });
    const server = app.listen(0, "127.0.0.1");
    mock.listen(0, "127.0.0.1");
    t.after(async () => {
      server.close();
      mock.close();
      await db.close();
    });
    await Promise.all([once(server, "listening"), once(mock, "listening")]);
    process.env.GROQ_BASE_URL = "http://127.0.0.1:" + mock.address().port;
    process.env.GROQ_API_KEY = "local-test-only";
    const token = crypto.randomUUID();
    await db.create(
      { city: "Pune", diet: "veg", allergens: [], budget: 500 },
      token,
    );
    const send = async (message) => {
      const res = await fetch(
        "http://127.0.0.1:" + server.address().port + "/api/chat",
        {
          method: "POST",
          headers: {
            cookie: cookie + "=" + token,
            "content-type": "application/json",
          },
          body: JSON.stringify({ message }),
        },
      );
      assert.equal(res.status, 200);
      return (await res.text()).trim().split("\n").map(JSON.parse);
    };
    for (const fault of [
      408,
      429,
      503,
      "invalid",
      "forged",
      "retry",
      "partial",
      "length",
    ]) {
      await t.test(String(fault), async () => {
        mode = fault;
        attempts = 0;
        const events = await send("add one of your favourites");
        assert.equal(
          attempts,
          typeof mode === "number" || mode === "retry" ? 2 : 1,
        );
        assert.match(
          events.map((e) => e.text).join(""),
          mode === "retry"
            ? /Which dish/
            : mode === 429
              ? /request limit/
              : /couldn't|unavailable|interrupted/,
        );
        assert.ok(
          !events.some(
            (e) =>
              e.confirmationId ||
              e.tool === "place_order" ||
              e.tool === "add_to_cart",
          ),
        );
        const state = await db.run(token, ({ c }) => c.state());
        assert.deepEqual(state.cart, []);
        assert.deepEqual(state.orders, []);
      });
    }
    const events = await send("Add D0101");
    assert.ok(events.at(-1).confirmationId);
    const tightened = await send("₹170 including delivery");
    assert.match(tightened.at(-1).text, /conflicts/);
    const state = await db.run(token, ({ c }) => c.state());
    assert.ok(!state.confirmation);
    assert.deepEqual(state.orders, []);
  },
);
