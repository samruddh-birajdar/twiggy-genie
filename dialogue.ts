import { z } from "zod";
import { menu, shop } from "./commerce.ts";

const item = z.object({
  id: z.string(),
  name: z.string(),
  restaurant: z.string().optional(),
  price: z.number(),
});
const line = item.extend({ quantity: z.number() });
export const editSchema = z.strictObject({
  dishId: z.string(),
  quantity: z.int().min(0).max(99),
  replaceDishId: z.string().optional(),
});
type Plan =
  | { question: string }
  | { edit: z.infer<typeof editSchema> }
  | { readOnly: boolean };
const words: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  ek: 1,
  do: 2,
  teen: 3,
  एक: 1,
  दो: 2,
};
const heat: Record<string, number> = Object.fromEntries(
  menu.map((d) => [d.id, d.spice]),
);
export function plan(
  message: string,
  rawItems: unknown,
  rawLines: unknown,
  previous?: string,
  priorRequest?: string,
): Plan {
  const s = message
    .toLowerCase()
    .trim()
    .replace(/[.!।]+$/, "");
  const lines = z.array(line).parse(rawLines);
  const items = z.array(item).parse(rawItems);
  const tokens = new Set(s.split(/[^a-z0-9]+/));
  const mentioned = (id: string) => tokens.has(id.toLowerCase());
  const explicit = menu.filter((d) => mentioned(d.id));
  const named = explicit.length
    ? explicit
    : items.filter((d) => s.includes(d.name.toLowerCase()));
  const matches = (id: string) => named.some((d) => d.id === id);
  const answering =
    !!previous && /which (?:available |one )?dish.*add/i.test(previous);
  if (
    named.length === 1 &&
    (s === named[0].id.toLowerCase() || s === named[0].name.toLowerCase()) &&
    priorRequest
  ) {
    if (previous === "Which dish should I change?")
      return plan(priorRequest + " " + s, items, lines);
    if (
      previous?.startsWith("Which dish should replace ") ||
      previous?.startsWith("Which replacement would")
    )
      return plan(priorRequest + " with " + s, items, lines);
  }
  // Only resolve ordinals against a list we just showed. Recheck eligibility.
  const ordinal = /^(?:the )?(first|second|third|1|2|3)(?: one)?$/.exec(s);
  if (ordinal && previous?.startsWith("Which dish ID should I add first?\n")) {
    const index = ["first", "second", "third"].indexOf(ordinal[1]);
    const choice = previous.split("\n").slice(1)[
      index < 0 ? Number(ordinal[1]) - 1 : index
    ];
    const id = choice?.match(/^(D[0-9]{4}) /)?.[1];
    if (!id || !items.some((d) => d.id === id))
      return { question: "Which available dish ID should I add?" };
    return { edit: { dishId: id, quantity: 1 } };
  }
  const change = /\b(swap|replace|instead of|switch)\b|badal/.test(s);
  const remove = /\b(remove|delete|hatao)\b/.test(s);
  const add =
    /\b(add|order|put|get me|jodo|karo|kardo|chahiye)\b|जोड़|कर दो/.test(s);
  const quantity = s.match(
    /(?:make (?:it|that|them)|quantity(?: to)?|set it to)\s+(\d+|one|two|three|four|five)\b|^(do|teen|ek|दो|एक) (?:kar do|kardo|कर दो)$/,
  );
  const ask = { question: "Which dish should I change?" };
  if (/\b(don't|don’t|do not|never|don't add|mat karo|not yet)\b/.test(s))
    return {
      question: "I left the cart unchanged. What would you like instead?",
    };
  if (/^(what|which|should|would|how much|can i|suggest|recommend)\b/.test(s))
    return { readOnly: true };
  if (change) {
    const sourceName =
      /^(?:swap|replace|switch) (?:the )?(.+?) (?:with|for|to) /.exec(s)?.[1];
    if (
      sourceName &&
      !/^(it|that|this)$/.test(sourceName) &&
      !lines.some((l) => l.name.toLowerCase().includes(sourceName))
    )
      return ask;
    const sources = lines.filter((l) => matches(l.id));
    const old =
      sources.length === 1
        ? sources[0]
        : !sources.length && lines.length === 1
          ? lines[0]
          : undefined;
    if (!old) return ask;
    let choices = items.filter(
      (d) => d.id !== old.id && !lines.some((l) => l.id === d.id),
    );
    const target = named.filter((d) => d.id !== old.id);
    if (target.length)
      choices = choices.filter((d) => target.some((t) => t.id === d.id));
    else if (/less spicy|milder|kam teekha/.test(s))
      choices = choices.filter((d) => heat[d.id] < heat[old.id]);
    else if (/cheaper/.test(s))
      choices = choices.filter((d) => d.price < old.price);
    else return { question: "Which dish should replace " + old.name + "?" };
    if (choices.length !== 1)
      return {
        question: choices.length
          ? "Which replacement would you like: " +
            choices
              .slice(0, 3)
              .map((i) => i.name + " " + i.id)
              .join(" or ") +
            "?"
          : "No matching replacement fits. Would you like to keep the cart unchanged?",
      };
    return {
      edit: {
        dishId: choices[0].id,
        replaceDishId: old.id,
        quantity: old.quantity,
      },
    };
  }
  if (
    remove &&
    named.length === 0 &&
    !/^(remove|delete) (it|that|this)$/.test(s)
  )
    return ask;
  if (quantity || remove) {
    const targets = lines.filter((l) => !named.length || matches(l.id));
    if (targets.length !== 1) return ask;
    const word = quantity?.[1] ?? quantity?.[2] ?? "0";
    return {
      edit: {
        dishId: targets[0].id,
        quantity: remove ? 0 : (words[word] ?? Number(word)),
      },
    };
  }
  if (
    /^(?:please )?(?:add|order|get me|add it|order it|add something|order something|i want food|add food|order food|kuch order karo)$/.test(
      s,
    )
  )
    return { question: "Which dish would you like me to add?" };
  if (
    /\b(suggest|recommend|show|list|options|what|which|compare|how much|can i|dikhao|batao)\b/.test(
      s,
    ) ||
    s.endsWith("?")
  )
    return { readOnly: true };
  if ((add || answering) && named.length > 1)
    return {
      question:
        "Which dish ID should I add first?\n" +
        named
          .slice(0, 3)
          .map((d) => {
            const item = items.find((i) => i.id === d.id);
            return (
              d.id +
              " · " +
              d.name +
              (item
                ? " · " + (item.restaurant ?? "") + " · ₹" + item.price
                : " · unavailable")
            );
          })
          .join("\n"),
    };
  if (
    (add || answering) &&
    named.length === 1 &&
    !items.some((d) => d.id === named[0].id)
  )
    return {
      question:
        "That dish doesn’t fit the current filters. Would you like another option?",
    };
  const exact = /^add ([1-9]\d?) d\d{4}$/.exec(s);
  if (exact && named.length === 1)
    return { edit: { dishId: named[0].id, quantity: Number(exact[1]) } };
  if (named.length === 1 && /^add (?:one |1 )?d[0-9]{4}$/.test(s))
    return { edit: { dishId: named[0].id, quantity: 1 } };
  if (
    answering &&
    named.length === 1 &&
    !add &&
    (s === named[0].id.toLowerCase() || s === named[0].name.toLowerCase())
  )
    return { edit: { dishId: named[0].id, quantity: 1 } };
  return { readOnly: !add };
}

export function eligibleForModel(raw: unknown, lines: unknown, budget: number) {
  const cart = z.array(line).parse(lines);
  return z
    .array(item.passthrough())
    .parse(raw)
    .filter(
      (d) =>
        cart.some((l) => l.id === d.id) ||
        cart.reduce((n, l) => n + l.quantity * l.price, shop.fee) + d.price <=
          budget,
    );
}
