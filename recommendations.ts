import { z } from "zod";
import {
  allowed,
  visible,
  shop,
  type commerce,
  type Profile,
} from "./commerce.ts";

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  hourCycle: "h23",
});
export function mealAt(ms: number) {
  const hour = Number(clock.format(ms));
  if (hour >= 5 && hour < 11) return "Breakfast";
  if (hour >= 11 && hour < 16) return "Lunch";
  if (hour >= 16 && hour < 19) return "Evening snack";
  if (hour >= 19 && hour < 23) return "Dinner";
  return "Late night";
}
const patterns = {
  Breakfast: /idli|poha|dosa|paratha/i,
  Lunch: /rice|thali|biryani/i,
  "Evening snack": /chaat|roll|samosa/i,
  Dinner: /curry|dal|paneer/i,
  "Late night": /roll|sandwich/i,
};
const slots: Record<ReturnType<typeof mealAt>, string[]> = {
  Breakfast: ["poha", "egg"],
  Lunch: ["dal", "chicken"],
  "Evening snack": ["egg", "poha"],
  Dinner: ["chicken", "dal"],
  "Late night": ["egg", "poha"],
};
export const picksSchema = z.object({
  meal: z.string(),
  pickId: z.string().nullable(),
  usualId: z.string().nullable(),
  count: z.number(),
  matchedTime: z.boolean(),
});
export function recommendations(
  p: Profile,
  c: ReturnType<typeof commerce>,
  now = Date.now(),
  restaurantId?: string,
) {
  const meal = mealAt(now);
  const cart = c.view();
  const fits = visible(p, restaurantId ?? cart.lines[0]?.restaurantId).filter(
    (d) =>
      cart.total + (cart.lines.length ? 0 : shop.fee) + d.price <= p.budget,
  );
  const history = c
    .state()
    .orders.map(([, order]) => order)
    .filter((o) => !o.cancelled)
    .sort((a, b) => b.created - a.created)
    .slice(0, 20);
  const ranked = fits
    .map((d) => {
      const orders = history.filter((o) =>
        o.receipt.lines.some((l) => l.id === d.id),
      );
      return {
        id: d.id,
        count: orders.length,
        last: orders[0]?.created ?? 0,
        slot:
          slots[meal].indexOf(d.id) >= 0
            ? slots[meal].indexOf(d.id)
            : patterns[meal].test(d.name)
              ? 0
              : -1,
      };
    })
    .sort(
      (a, b) =>
        b.count - a.count || b.last - a.last || a.id.localeCompare(b.id),
    );
  const usual = ranked.find((r) => r.count > 0);
  const timed = ranked
    .filter((r) => r.slot >= 0)
    .sort((a, b) => b.count - a.count || a.slot - b.slot)[0];
  return {
    meal,
    pickId: timed?.id ?? ranked[0]?.id ?? null,
    usualId: usual?.id ?? null,
    count: usual?.count ?? 0,
    matchedTime: !!timed,
  };
}
