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
      assert.match(await send("yes"), /order placed/);
      assert.match(await send("yes"), /preview/);
    } finally {
      await post("auth/logout", {});
    }
  },
);
