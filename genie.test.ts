import "./fixture.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import app, { db } from "./server.ts";
test(
  "Groq orders through MCP with explicit approval",
  { skip: !process.env.TEST_GENIE },
  async (t) => {
    let base = process.env.TEST_GENIE;
    if (base === "local") {
      const http = app.listen(0, "127.0.0.1");
      t.after(async () => {
        http.close();
        await db?.close();
      });
      await once(http, "listening");
      const a = http.address();
      assert.ok(a && typeof a === "object");
      base = "http://127.0.0.1:" + a.port;
    }
    let cookie = "";
    async function post(path: string, data: object) {
      const r = await fetch(base + "/api/" + path, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      assert.ok(r.ok, String(r.status));
      return r;
    }
    const guest = await post("auth/guest", {});
    cookie = guest.headers.get("set-cookie")!.split(";")[0];
    try {
      let confirmationId: string | undefined;
      async function send(message: string) {
        const r = await post("chat", { message, confirmationId });
        const events = (await r.text())
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s));
        confirmationId = events.at(-1)?.confirmationId;
        const reply = events.map((e) => e.text).join("");
        console.log(
          events.map((e) => e.tool).filter(Boolean),
          reply.slice(0, 140),
        );
        return reply;
      }
      assert.match(await send("yes"), /preview/);
      assert.match(await send("Add one dal to my cart"), /180/);
      assert.match(await send("make it two"), /330/);
      const placed = await send("yes");
      assert.match(placed, /order placed/);
      const id = placed.split(" ").at(-1);
      async function events(session: string) {
        const r = await fetch(base + "/api/orders/events", {
          headers: { cookie: session },
          signal: AbortSignal.timeout(12000),
        });
        assert.equal(r.status, 200);
        const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
        let data = "";
        try {
          while (!data.includes("\n\n")) {
            const { done, value } = await reader.read();
            if (done) break;
            data += value;
          }
          return JSON.parse(data.split("data: ")[1].split("\n")[0]);
        } finally {
          await reader.cancel();
        }
      }
      const orders = await events(cookie);
      assert.equal(orders[0].orderId, id);
      assert.equal(orders[0].receipt.total, 330);
      assert.match(await send("What's my usual?"), /Spicy Jain dal/);
      assert.match(await send("What should I eat now?"), /IST/);
      const demo = await (await post("demo", {})).json();
      assert.equal(demo.cart.total, 0);
      assert.equal(demo.suggestions.usualId, "dal");
      const owner = cookie;
      cookie = (await post("auth/guest", {})).headers
        .get("set-cookie")!
        .split(";")[0];
      try {
        assert.deepEqual(await events(cookie), []);
        assert.equal(
          (await (await post("demo", {})).json()).suggestions.usualId,
          null,
        );
      } finally {
        await post("auth/logout", {});
        cookie = owner;
      }
      assert.match(await send("track order " + id), /placed|accepted/);
      assert.match(await send("cancel order " + id), /cancelled/);
      assert.equal((await events(cookie))[0].status, "CANCELLED");
      assert.match(await send("My usual"), /No previous dish/);
      assert.match(await send("yes"), /preview/);
    } finally {
      await post("auth/logout", {});
    }
  },
);
