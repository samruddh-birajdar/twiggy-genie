import type { Profile } from "./commerce.ts";

export type Limits = {
  budget?: number;
  diet?: Profile["diet"];
  allergens?: string[];
  eta?: number;
};
const diets = ["jain", "veg", "eggetarian", "nonveg"];
function stricter(a: Profile["diet"], b: Profile["diet"]) {
  return diets.indexOf(a) < diets.indexOf(b) ? a : b;
}
export function applyLimits(p: Profile, l: Limits) {
  return {
    ...p,
    budget: Math.min(p.budget, l.budget ?? Infinity),
    diet: stricter(p.diet, l.diet ?? "nonveg"),
    allergens: [...new Set([...p.allergens, ...(l.allergens ?? [])])],
    maxEta: l.eta,
  };
}
// Extract explicit constraints independently of model tool arguments.
export function parseLimits(raw: string, prior: Limits = {}): Limits {
  const s = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d),(?=(?:\d{2},)*\d{3}\b)/g, "$1");
  const l = { ...prior };
  const money =
    /(under|below|less than|within|up to|at most|max(?:imum)?|budget(?: is| of)?|no more than|not more than)\s*[:=]?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)(?![\d.]|\s*(?:min|minute|hour|hr))/g;
  for (const [, op, n] of s.matchAll(money)) {
    const amount = /^(under|below|less than)$/.test(op)
      ? Math.ceil(+n) - 1
      : Math.floor(+n);
    l.budget = Math.max(0, Math.min(amount, l.budget ?? 1000000));
  }
  for (const [, amount, op] of s.matchAll(
    /(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(?:rupees?|rs|rupaye|रुपये)?\s*(mein|me\b|ke andar|se kam|के अंदर|से कम|में|or less|max\b|including (?:delivery|fees)|with delivery|all[- ]in|total\b)/g,
  )) {
    const cap = /kam|कम/.test(op)
      ? Math.ceil(+amount) - 1
      : Math.floor(+amount);
    l.budget = Math.min(cap, l.budget ?? Infinity);
  }
  for (const [, strict, minutes] of s.matchAll(
    /(under |less than )?(\d+)\s*(?:minutes?|mins?|मिनट)/g,
  ))
    l.eta = Math.min(+minutes - Number(!!strict), l.eta ?? Infinity);
  const diet = /\bjain\b|जैन/.test(s)
    ? "jain"
    : /\b(veg|vegetarian|pure veg|no meat)\b|शाकाहारी/.test(
          s
            .replace(/\b(?:no|avoid|without) non[- ]?veg(?:etarian)?\b/g, "veg")
            .replace(/non[- ]?veg(etarian)?/g, ""),
        )
      ? "veg"
      : /eggetarian/.test(s)
        ? "eggetarian"
        : null;
  if (diet) l.diet = stricter(diet, l.diet ?? "nonveg");
  const exclusions = [...(prior.allergens ?? [])];
  if (/\beggless\b/.test(s)) exclusions.push("egg");
  // Keep each exclusion clause separate, including lists after a single "no".
  for (const match of s.matchAll(
    /\b(?:no|without|avoid|exclude|allergic to|allergy to|can't eat|do not add)\s+/g,
  )) {
    const clause = s
      .slice(match.index + match[0].length)
      .split(
        /[.;!?]|\b(?:please|with|but|under|within|add|order|i want|i am|no|without|avoid|exclude)\b/,
      )[0];
    for (const part of clause.split(/,|\b(?:and|or)\b/)) {
      const term = part.trim();
      if (term && !/^(more than|meat|non[- ]?veg|spicy)/.test(term))
        exclusions.push(term);
    }
  }
  for (const m of s.matchAll(
    /(gluten|dairy|soy|shellfish|peanuts?|groundnuts?|nuts?|eggs?|anda|moongphali|मूंगफली|अंडे?)\s*[- ]?(?:free|allerg|nahi|mat|नहीं|से एलर्जी)/g,
  ))
    exclusions.push(m[1]);
  if (exclusions.length) l.allergens = [...new Set(exclusions)];
  if ((l.allergens?.length ?? 0) > 64) throw Error("Too many exclusions");
  if (l.budget !== undefined)
    l.budget = Math.max(0, Math.min(1000000, l.budget));
  return l;
}
