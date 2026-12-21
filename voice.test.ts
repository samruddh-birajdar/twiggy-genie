import "./fixture.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import app, { db } from "./server.ts";
test(
  "Hinglish edits, confirmation and transcribed audio",
  { skip: !process.env.TEST_VOICE },
  async (t) => {
    let base = process.env.TEST_VOICE;
    if (base === "local") {
      const http = app.listen(0, "127.0.0.1");
      t.after(async () => {
        http.close();
        await db?.close();
      });
      await once(http, "listening");
      const addr = http.address();
      assert.ok(addr && typeof addr === "object");
      base = "http://127.0.0.1:" + addr.port;
    }
    const audio = execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "flite=text=Please add one spicy dish to my cart",
      "-ar",
      "16000",
      "-f",
      "webm",
      "-c:a",
      "libopus",
      "pipe:1",
    ]);
    let cookie = "";
    const post = (path: string, body: object) =>
      fetch(base + "/api/" + path, {
        method: "POST",
        headers: {
          cookie,
          "content-type": Buffer.isBuffer(body)
            ? "audio/webm"
            : "application/json",
        },
        body: Buffer.isBuffer(body)
          ? new Uint8Array(body)
          : JSON.stringify(body),
      });
    assert.equal((await post("voice", audio)).status, 401);
    const guest = await post("auth/guest", {});
    cookie = guest.headers.get("set-cookie")!.split(";")[0];
    try {
      const transcribed = await post("voice", audio);
      assert.equal(transcribed.status, 200);
      const transcript = (await transcribed.json()).text;
      console.log(transcript);
      assert.match(transcript, /spicy/i);
      assert.equal((await (await post("demo", {})).json()).cart.total, 0);
      let confirmationId: string | undefined;
      async function say(message: string) {
        const r = await post("chat", {
          message,
          confirmationId,
          language: "hinglish",
        });
        const rows = (await r.text())
          .trim()
          .split("\n")
          .map((x) => JSON.parse(x));
        confirmationId = rows.at(-1).confirmationId;
        const reply = rows.map((x) => x.text).join("");
        console.log(reply.slice(0, 115));
        return reply;
      }
      assert.match(await say("haan"), /preview/);
      assert.match(await say("Ek dal cart mein add karo"), /180/);
      assert.match(await say("do kar do"), /330/);
      assert.match(await say("nahi"), /nahi kiya/);
      assert.match(await say("कार्ट दिखाओ"), /330/);
      assert.match(await say("हाँ"), /Demo order ho gaya/);
    } finally {
      await post("auth/logout", {});
    }
  },
);
