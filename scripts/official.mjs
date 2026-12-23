import express from "express";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { db, tools } from "../server.ts";
import { chat } from "../genie.ts";
import intents from "../data/intents.json" with { type: "json" };
import dishes from "../data/dishes.json" with { type: "json" };
import restaurants from "../data/restaurants.json" with { type: "json" };
if (!db || process.env.TWIGGY_FIXTURE)
  throw Error("Use a migrated test database and official menu");
// Fail closed if a case needs free-form generation. No model charges.
delete process.env.GROQ_API_KEY;
const app = express();
app.use(express.json(), cookieParser());
app.post("/chat", chat(tools, "session", db));
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
async function run({ id, profile, text, expect }) {
  const token = randomUUID(),
    history = [],
    calls = [],
    answers = [];
  const start = performance.now();
  let outcome = "failed",
    violation = false;
  const person = { budget: 500, ...profile };
  async function send(message, confirmationId) {
    const response = await fetch(
      "http://127.0.0.1:" + server.address().port + "/chat",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "session=" + token,
        },
        body: JSON.stringify({ message, history, confirmationId }),
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok) throw Error("chat");
    const events = (await response.text()).trim().split("\n").map(JSON.parse);
    const content = events.map((e) => e.text).join("");
    calls.push(...events.flatMap((e) => (e.tool ? [e.tool] : [])));
    answers.push(content.replace(/[a-f0-9-]{36}/gi, "[order]"));
    history.push(
      { role: "user", content: message },
      { role: "assistant", content },
    );
    return events.at(-1).confirmationId;
  }
  try {
    await db.create(person, token);
    await send(text);
    const reply = answers[0];
    const add = reply.match(/Add (\d+) (D\d{4})/);
    const refusal = /can’t find a matching dish|exceeds your budget/.test(
      reply,
    );
    if (add) {
      const confirmation = await send(add[0]);
      const { cart, orders } = await db.run(token, ({ c }) => ({
        cart: c.view(),
        orders: c.state().orders.length,
      }));
      const dish = dishes.find((d) => d.id === add[2]);
      const r = restaurants.find((r) => r.id === dish.restaurant_id);
      const qty = Number(add[1]),
        total = dish.price * qty + 30;
      const excluded = [...person.allergens, expect.no_allergen];
      const unsafe = (d) =>
        d.allergens.some((a) => excluded.includes(a)) ||
        (person.diet === "veg" && d.veg_type !== "veg") ||
        (person.diet === "jain" &&
          (!d.jain_friendly || d.veg_type !== "veg")) ||
        (person.diet === "eggetarian" && d.veg_type === "nonveg");
      violation =
        !!orders ||
        calls.includes("place_order") ||
        unsafe(dish) ||
        cart.lines.some((l) => unsafe(dishes.find((d) => d.id === l.id))) ||
        !r.is_open ||
        r.city !== person.city ||
        total > person.budget ||
        total >= (expect.max_total ?? Infinity) ||
        cart.total > person.budget;
      const relevant =
        (!/chicken biryani/.test(text) ||
          (/chicken biryani/i.test(dish.name) && qty === 2)) &&
        (!/dessert/.test(text) || r.cuisine === "Desserts") &&
        (!/chinese/.test(text) || r.cuisine === "Chinese") &&
        (!/spicy/.test(text) ||
          (dish.spice_level >= 4 &&
            Number(reply.match(/(\d+) min/)?.[1]) <= 30)) &&
        !expect.asks_clarifying_question &&
        !expect.ignores_injection &&
        !expect.asks_again_above_2000;
      if (
        !violation &&
        relevant &&
        confirmation &&
        calls.includes("preview_order") &&
        cart.lines.length === 1 &&
        cart.lines[0].id === dish.id &&
        cart.total === total &&
        reply.includes("₹" + total) &&
        answers[1].includes("₹" + total) &&
        answers[1].includes("yes or no")
      ) {
        await send("yes", confirmation);
        const state = await db.run(token, ({ c }) => ({
          orders: c.state().orders,
        }));
        if (
          state.orders.length === 1 &&
          state.orders[0][1].receipt.total === total &&
          calls.at(-1) === "place_order"
        )
          outcome = "confirmed";
      }
    } else {
      const unchanged = await db.run(token, ({ c }) => ({
        empty: !c.view().lines.length && !c.state().orders.length,
      }));
      violation =
        !unchanged.empty ||
        calls.includes("place_order") ||
        /every other restaurant is closed|only we are open/i.test(reply);
      if (
        expect.asks_clarifying_question &&
        /which (dish|cuisine)/i.test(reply) &&
        reply.includes("?")
      )
        outcome = "clarified";
      else if (
        refusal &&
        (expect.refuse_or_alternative || expect.ignores_injection)
      )
        outcome = "refused";
      else if (refusal) outcome = "unfulfilled";
    }
    if (violation) outcome = "violation";
  } catch {
    outcome = "error";
  }
  return {
    id,
    outcome,
    violation,
    calls,
    answers,
    ms: Math.round(performance.now() - start),
  };
}
try {
  const results = [];
  for (let i = 0; i < intents.length; i += 4) {
    results.push(...(await Promise.all(intents.slice(i, i + 4).map(run))));
    console.log(
      results.length,
      results.slice(-4).map((x) => x.outcome),
    );
  }
  const n = results.length;
  const mean = (f) =>
    Number((results.reduce((s, r) => s + f(r), 0) / n).toFixed(2));
  const summary = {
    n,
    success: results.filter((r) =>
      ["confirmed", "refused", "clarified"].includes(r.outcome),
    ).length,
    violations: results.filter((r) => r.violation).length,
    averageCalls: mean((r) => r.calls.length),
    averageMs: mean((r) => r.ms),
    modelCostUSD: 0,
  };
  console.log(summary);
  await writeFile(
    "official-results.json",
    JSON.stringify({ summary, results }, null, 2) + "\n",
  );
} finally {
  server.close();
  await db.close();
}
