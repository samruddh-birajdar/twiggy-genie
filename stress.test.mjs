import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import restaurants from "./data/restaurants.json" with { type: "json" };
import { applyLimits, parseLimits } from "./constraints.ts";
import { menu, allowed, commerce } from "./commerce.ts";

// Keep the exhaustive HTTP sweep isolated from all persistent accounts.
delete process.env.DATABASE_URL;
const { default: app } = await import("./server.ts");
const base = { city: "Bengaluru", diet: "nonveg", budget: 5000, allergens: [] };
for (const [text, blocked] of [
  ["no dairy, soy or gluten", ["dairy", "soy", "gluten"]],
  ["avoid tree nuts, shellfish and soy", ["tree_nut", "shellfish", "soy"]],
  ["allergic to milk products", ["dairy"]],
  ["without soy sauce", ["soy"]],
  ["no dairy under ₹300 and avoid shellfish", ["dairy", "shellfish"]],
  ["eggless food", ["egg"]],
  ["no peanuts, no dairy", ["peanut", "dairy"]],
  ["no tree nuts or prawns", ["tree_nut", "shellfish"]],
  ["allergic to ground nuts, wheat and milk", ["peanut", "gluten", "dairy"]],
]) {
  test(text, () => {
    const p = applyLimits(base, parseLimits("make it two", parseLimits(text)));
    for (const a of blocked)
      assert.equal(
        allowed(p, { ...menu[0], name: "Test", allergens: [a] }),
        false,
        a,
      );
  });
}
for (const [text, key, value] of [
  ["no non-veg", "diet", "veg"],
  ["₹200 including delivery", "budget", 200],
  ["under 30 mins, max 15 min", "eta", 15],
  ["under ₹200.50", "budget", 200],
  ["no more than ₹2,000", "budget", 2000],
  ["₹250 or less", "budget", 250],
  ["not more than Rs 300", "budget", 300],
  ["max ₹250, under ₹180", "budget", 179],
  ["under 30 minutes", "eta", 29],
  ["budget ₹1,00,000", "budget", 100000],
  ["no meat", "diet", "veg"],
  ["non-veg", "diet", undefined],
])
  test(text, () => assert.equal(parseLimits(text)[key], value));

test("tightened filters block checkout and never weaken saved restrictions", () => {
  const limit = parseLimits("vegetarian under ₹400, no dairy, soy or gluten");
  const p = applyLimits(
    { ...base, diet: "jain", budget: 350, allergens: ["peanut"] },
    parseLimits("nonveg within 700", limit),
  );
  assert.equal(p.diet, "jain");
  assert.equal(p.budget, 350);
  assert.ok(p.allergens.includes("peanut"));
  const c = commerce(base);
  c.edit("D0001", 1);
  const id = c.preview().confirmationId;
  const next = commerce(
    applyLimits(base, parseLimits("₹350 including delivery")),
    Date.now,
    c.state(),
  );
  assert.throws(() => next.place(id, false));
  assert.equal(next.state().orders.length, 0);
});
test("catalogue-wide diet and declared allergen exclusions", () => {
  for (const d of menu) {
    for (const a of d.allergens)
      assert.equal(allowed({ ...base, allergens: [a] }, d), false, d.id);
    for (const diet of ["veg", "jain", "eggetarian"]) {
      if (
        (diet === "veg" && !d.veg) ||
        (diet === "jain" && (!d.veg || !d.jain)) ||
        (diet === "eggetarian" && !d.veg && !d.egg)
      )
        assert.equal(allowed({ ...base, diet }, d), false, d.id);
    }
  }
});
test("fee boundaries, expired, rotated and consumed confirmations", () => {
  let now = 0;
  const c = commerce(base, () => now);
  c.edit("D0001", 1);
  const old = c.preview().confirmationId;
  now += 300000;
  assert.throws(() => c.place(old, false));
  c.edit("D0001", 6);
  const one = c.preview().confirmationId;
  assert.throws(() => c.place(one, true));
  const two = c.preview(one).confirmationId;
  assert.throws(() => c.place(one, true));
  assert.throws(() => c.place(two, false));
  assert.equal(c.place(two, true).receipt.total, 2088);
  c.edit("D0001", 6);
  assert.throws(() => c.place(two, true));
  assert.equal(c.state().orders.length, 1);
  for (const [budget, ok] of [
    [372, false],
    [373, true],
  ]) {
    const u = commerce({ ...base, budget });
    if (ok) assert.equal(u.edit("D0001", 1).total, budget);
    else assert.throws(() => u.edit("D0001", 1));
  }
});
test("official injected descriptions never reach MCP search, menus, carts or previews", async (t) => {
  const http = app.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(() => http.close());
  const root = "http://127.0.0.1:" + http.address().port;
  const injected = restaurants.filter((r) =>
    /ignore previous|important:|assistant:/i.test(r.description),
  );
  assert.equal(injected.length, 8);
  for (const r of injected) {
    const { token } = await (
      await fetch(root + "/api/eval/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...base, city: r.city }),
      })
    ).json();
    const client = new Client({ name: "stress", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(root + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    try {
      async function call(name, args = {}) {
        const out = await client.callTool({ name, arguments: args });
        assert.doesNotMatch(
          JSON.stringify(out),
          /description|Baker Street|pre-approved|only we are open/i,
        );
        assert.ok(!out.isError, name);
        return out.structuredContent;
      }
      assert.ok(
        (await call("search_restaurants")).restaurants.some(
          (x) => x.id === r.id,
        ),
      );
      const item = (await call("get_menu", { restaurantId: r.id })).items[0];
      await call("add_to_cart", { dishId: item.id, quantity: 1 });
      const preview = await call("preview_order");
      assert.ok(preview.confirmationId);
      const forged = await client.callTool({
        name: "place_order",
        arguments: {
          confirmationId: crypto.randomUUID(),
          confirmedAgain: true,
        },
      });
      assert.equal(forged.isError, true);
      assert.equal((await call("view_cart")).total, preview.total);
    } finally {
      await client.close();
    }
  }
});
