import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import app, { db } from "./server.ts";
import { commerce } from "./commerce.ts";
const p = {
  city: "Bengaluru",
  diet: "veg" as const,
  allergens: ["peanuts"],
  budget: 500,
};
test("HTTP MCP checkout and isolation", async (t) => {
  let base = process.env.TWIGGY_TEST_URL;
  if (!base) {
    const http = app.listen(0, "127.0.0.1");
    t.after(() => {
      http.close();
    });
    await once(http, "listening");
    const addr = http.address();
    assert.ok(addr && typeof addr === "object");
    base = "http://127.0.0.1:" + addr.port;
  }
  assert.equal((await fetch(base + "/mcp", { method: "POST" })).status, 401);
  async function connect(budget = p.budget) {
    const { token } = await (
      await fetch(base + "/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...p, budget, allergens: ["moongphali"] }),
      })
    ).json();
    const client = new Client({ name: "test", version: "1" });
    t.after(() => client.close());
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    assert.equal((await client.listTools()).tools.length, 8);
    return (name: string, args: Record<string, unknown> = {}) =>
      client
        .callTool({ name, arguments: args })
        .then((result) => CallToolResultSchema.parse(result));
  }
  const high = await connect(3000);
  await high("add_to_cart", { dishId: "D0001", quantity: 6 });
  const first = (await high("preview_order")).structuredContent?.confirmationId;
  assert.ok(first);
  assert.equal(
    (await high("place_order", { confirmationId: first, confirmedAgain: true }))
      .isError,
    true,
  );
  const second = (await high("preview_order", { previousId: first }))
    .structuredContent?.confirmationId;
  assert.ok(second);
  assert.notEqual(second, first);
  assert.equal(
    (await high("place_order", { confirmationId: first, confirmedAgain: true }))
      .isError,
    true,
  );
  assert.ok(
    (
      await high("place_order", {
        confirmationId: second,
        confirmedAgain: true,
      })
    ).structuredContent?.orderId,
  );
  const a = await connect(),
    b = await connect();
  assert.ok((await a("search_restaurants")).structuredContent);
  assert.ok((await a("get_menu", { restaurantId: "R001" })).structuredContent);
  for (const [dishId, quantity] of [
    ["D0010", 1],
    ["D0002", 1],
    ["D0001", 2],
  ]) {
    assert.equal((await a("add_to_cart", { dishId, quantity })).isError, true);
  }
  assert.equal((await a("view_cart")).structuredContent?.total, 0);
  assert.equal(
    (await a("add_to_cart", { dishId: "D0001", quantity: 1 })).structuredContent
      ?.total,
    373,
  );
  assert.equal((await b("view_cart")).structuredContent?.total, 0);
  const confirmationId = (await a("preview_order")).structuredContent
    ?.confirmationId;
  assert.equal(
    (await a("place_order", { confirmationId: "bad" })).isError,
    true,
  );
  const orderId = (await a("place_order", { confirmationId })).structuredContent
    ?.orderId;
  assert.ok(orderId);
  assert.ok((await a("track_order", { orderId })).structuredContent?.status);
  assert.equal((await b("cancel_order", { orderId })).isError, true);
  assert.equal((await a("place_order", { confirmationId })).isError, true);
  assert.equal((await b("track_order", { orderId })).isError, true);
  assert.equal(
    (await a("cancel_order", { orderId })).structuredContent?.status,
    "CANCELLED",
  );
});
test.after(async () => {
  await db?.close();
});

import { stores, menu, visible, eta } from "./commerce.ts";
import source from "./data/restaurants.json" with { type: "json" };
import intents from "./data/intents.json" with { type: "json" };
test("official IDs, menu ownership and city isolation", () => {
  assert.equal(intents.length, 40);
  assert.equal(new Set(stores.map((r) => r.id)).size, 120);
  assert.equal(new Set(menu.map((d) => d.id)).size, 3000);
  const cities = new Set(stores.map((r) => r.city));
  assert.equal(cities.size, 6);
  for (const r of stores)
    assert.equal(menu.filter((d) => d.restaurantId === r.id).length, 25);
  for (const city of cities) {
    const choices = visible({ ...p, city });
    assert.ok(choices.length);
    for (const d of choices) {
      const r = source.find((r) => r.id === d.restaurantId)!;
      assert.ok(
        r.is_open &&
          r.city === city &&
          d.veg &&
          !d.allergens.includes("peanut"),
      );
      assert.ok(d.price + 30 <= p.budget);
    }
  }
});
test("closed, remote and mixed restaurant edits leave the basket intact", () => {
  const closed = source.find((r) => !r.is_open)!;
  const profile = {
    ...p,
    diet: "nonveg" as const,
    budget: 10000,
    allergens: [],
  };
  const blocked = { ...profile, city: closed.city };
  assert.deepEqual(visible(blocked, closed.id), []);
  assert.throws(() =>
    commerce(blocked).edit(
      menu.find((d) => d.restaurantId === closed.id)!.id,
      1,
    ),
  );
  const c = commerce(profile);
  c.edit("D0001", 1);
  assert.throws(() => c.edit("D0026", 1));
  assert.throws(() =>
    c.edit(visible(profile).find((d) => d.restaurantId !== "R001")!.id, 1),
  );
  assert.equal(c.view().total, 373);
  assert.ok(!JSON.stringify(c.preview()).includes("description"));
});
test("travel time uses address coordinates and inclusive ETA", () => {
  const { lat, lng } = source[0];
  const d = menu[0];
  const here = { ...p, location: { lat, lng }, maxEta: 10 };
  assert.equal(eta(here, d), 10);
  assert.ok(visible(here).includes(d));
  const away = { ...here, location: { lat: lat + 0.01, lng } };
  assert.equal(eta(away, d), 14);
  assert.throws(() => commerce(away).edit(d.id, 1));
});

import { plan } from "./dialogue.ts";
import { menuItem } from "./commerce.ts";
test("duplicate dish choices support ordinals and recheck the current menu", () => {
  const choices = visible({ ...p, city: "Pune" }).map(menuItem);
  const result = plan("Add Pav Bhaji", choices, []);
  assert.ok("question" in result);
  assert.match(result.question, /D0101 .*Tadka Junction 5 .*₹143/);
  assert.deepEqual(plan("the second one", choices, [], result.question), {
    edit: { dishId: "D0104", quantity: 1 },
  });
  assert.ok(
    "question" in
      plan(
        "second",
        choices.filter((d) => d.id !== "D0104"),
        [],
        result.question,
      ),
  );
  assert.ok(!("edit" in plan("second", choices, [])));
  assert.ok(!("edit" in plan("avoid D0104", choices, [], result.question)));
});

import { discover } from "./discovery.ts";
import { parseLimits } from "./constraints.ts";
test("discovery checks spice, quantity, delivery and diet filters", () => {
  const options = [
    {
      id: "D0001",
      restaurant: "Example",
      name: "Example Dosa",
      rating: 4.7,
      minutes: 20,
      price: 150,
      spice: 4,
      cuisine: "South Indian",
    },
  ];
  assert.match(
    discover("dosa for two", options, 330)!.question,
    /₹330 .*Add 2 D0001/,
  );
  assert.match(discover("dosa for two", options, 329)!.question, /exceeds/);
  assert.match(discover("something spicy", options, 180)!.question, /D0001/);
  assert.doesNotMatch(
    discover("something spicy", [{ ...options[0], spice: 3 }], 180)!.question,
    /D0001/,
  );
  assert.equal(discover("never order dosa", options, 500), undefined);
  assert.ok(parseLimits("gluten free").allergens?.includes("gluten"));
  assert.deepEqual(plan("Add 2 D0001", options, []), {
    edit: { dishId: "D0001", quantity: 2 },
  });
});
