import "./fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { database } from "./database.ts";

test(
  "persist across pools and consume a preview once",
  { skip: !process.env.DATABASE_URL },
  async (t) => {
    const url = process.env.DATABASE_URL!;
    const token = randomUUID();
    const first = database(url);
    let id: string;
    try {
      await first.create(
        { city: "Pune", diet: "veg", allergens: [], budget: 500 },
        token,
      );
      await first.run(token, ({ c }) => c.edit("dal", 1));
      id = String(
        (await first.run(token, ({ c }) => c.preview())).confirmationId,
      );
    } finally {
      await first.close();
    }
    const second = database(url);
    t.after(() => second.close());
    const place = () => second.run(token, ({ c }) => c.place(id, false));
    const results = await Promise.allSettled([place(), place()]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const third = database(url);
    t.after(() => third.close());
    const persisted = await third.run(token, ({ c }) => ({
      count: c.state().orders.length,
      total: c.view().total,
    }));
    assert.deepEqual(persisted, { count: 1, total: 0 });
  },
);
