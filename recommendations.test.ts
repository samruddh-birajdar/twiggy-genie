import "./fixture.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { commerce, shop, type Profile } from "./commerce.ts";
import { mealAt, recommendations } from "./recommendations.ts";
const p: Profile = { city: "Pune", diet: "veg", allergens: [], budget: 500 };
const at = (time: string) => Date.parse("2026-12-21T" + time + ":00+05:30");
function order(c: ReturnType<typeof commerce>, dish: string, n = 1) {
  c.edit(dish, n);
  return c.place(c.preview().confirmationId, false).orderId;
}
test("meal boundaries use IST regardless of server location", () => {
  for (const [time, expected] of Object.entries({
    "04:59": "Late night",
    "05:00": "Breakfast",
    "11:00": "Lunch",
    "16:00": "Evening snack",
    "19:00": "Dinner",
    "23:00": "Late night",
  }))
    assert.equal(mealAt(at(time)), expected);
  const c = commerce(p);
  assert.equal(recommendations(p, c, at("08:00")).pickId, "poha");
  assert.equal(recommendations(p, c, at("13:00")).pickId, "dal");
  assert.equal(c.view().total, 0);
});
test("memory is per account, counts orders not portions and excludes cancellations", () => {
  let clock = 100;
  const c = commerce(p, () => clock++);
  order(c, "dal", 2);
  order(c, "poha");
  assert.equal(recommendations(p, c).usualId, "poha");
  const id = order(c, "dal");
  assert.equal(recommendations(p, c).count, 2);
  assert.equal(recommendations(p, c).usualId, "dal");
  c.track(id, true);
  assert.equal(recommendations(p, c).usualId, "poha");
  assert.equal(recommendations(p, commerce(p)).usualId, null);
});
test("saved orders never override new constraints or remaining budget", () => {
  const c = commerce(p);
  order(c, "poha");
  for (const update of [
    { allergens: ["moongphali"] },
    { diet: "jain" as const },
    { city: "Mumbai" },
    { budget: 119 },
  ]) {
    const next = { ...p, ...update };
    const result = recommendations(
      next,
      commerce(next, Date.now, c.state()),
      at("08:00"),
    );
    assert.equal(result.usualId, null);
    assert.notEqual(result.pickId, "poha");
  }
  c.edit("dal", 3);
  assert.equal(recommendations(p, c).pickId, null);
  c.edit("dal", 0);
  const original = shop.open;
  try {
    shop.open = false;
    assert.equal(recommendations(p, c).usualId, null);
  } finally {
    shop.open = original;
  }
});
