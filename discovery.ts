import { z } from "zod";
const candidate = z.object({
  id: z.string(),
  name: z.string(),
  restaurant: z.string(),
  cuisine: z.string(),
  price: z.number(),
  minutes: z.number(),
  spice: z.number(),
  rating: z.number(),
});

// Resolve concrete catalogue requests from eligible MCP results before free-form generation.
export function discover(text: string, raw: unknown, budget: number) {
  if (
    /\b(remove|replace|swap|instead|not|don't|never|cancel|except|avoid|add|d\d{4})\b/.test(
      text,
    )
  )
    return;
  if (/^(?:something|anything)(?: nice| good| tasty)?$/.test(text))
    return { question: "Which cuisine or dish are you in the mood for?" };
  const parsed = z.array(candidate).safeParse(raw);
  if (!parsed.success) return;
  const from = /\bfrom (.+?)(?:,|$)/.exec(text)?.[1];
  const request = text
    .replace(/\b(?:no|without|allergic to) [^,]+/g, "")
    .replace(/\bbiryanis\b/g, "biryani");
  const words =
    request.match(
      /\b(?:chicken|biryani|paneer|prawn|curry|egg|fried|rice|dosa|idli|pizza|pasta|burger|thali|noodles|mutton|fish|samosa|roll|pav|bhaji)\b/g,
    ) ?? [];
  const cuisine =
    /\b(chinese|dessert|south indian|north indian|seafood|street food|healthy)\b/.exec(
      request,
    )?.[1];
  const meal = /\b(lunch|dinner|breakfast|food|snack)\b/.test(request);
  const spicy =
    /\bspicy\b/.test(request) && !/(?:less|mild|not) spicy/.test(request);
  if (!words.length && !cuisine && !meal && !spicy && !from) return;
  const qty = /\b(?:order|get me) (\d+)\b|\bfor (two|three|four|\d+)\b/.exec(
    text,
  );
  const amount = qty?.[1] ?? qty?.[2] ?? "1";
  const count =
    ({ two: 2, three: 3, four: 4 } as Record<string, number>)[amount] ??
    Number(amount);
  const matches = parsed.data
    .filter(
      (d) =>
        (!from || d.restaurant.toLowerCase() === from) &&
        (!cuisine || d.cuisine.toLowerCase().startsWith(cuisine)) &&
        (!spicy || d.spice >= 4) &&
        (!meal || cuisine || d.cuisine !== "Desserts") &&
        words.every((w) =>
          d.name
            .toLowerCase()
            .split(/[^a-z]+/)
            .includes(w),
        ),
    )
    .sort((a, b) => b.rating - a.rating || a.minutes - b.minutes);
  const dish = matches.find(
    (d) => count > 0 && count <= 99 && d.price * count + 30 <= budget,
  );
  if (!dish)
    return {
      question: matches.length
        ? "That quantity exceeds your budget including delivery. Would you like fewer portions?"
        : "I can’t find a matching dish within your location, dietary and budget limits. Would you like another option?",
    };
  const total = dish.price * count + 30;
  return {
    question:
      count +
      " × " +
      dish.name +
      " (" +
      dish.id +
      ") from " +
      dish.restaurant +
      " · ₹" +
      total +
      " including delivery · " +
      dish.minutes +
      " min. Would you like a preview? Type “Add " +
      count +
      " " +
      dish.id +
      "”.",
  };
}
