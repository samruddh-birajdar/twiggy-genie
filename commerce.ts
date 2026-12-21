import { z } from "zod";
import { randomUUID } from "node:crypto";

const normalize = (s: string) => s.trim().toLowerCase();
export const profile = z.strictObject({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  city: z.string().trim().min(1).max(80),
  allergens: z.array(z.string().trim().min(1).max(80)).max(50),
  budget: z.int().positive().max(1000000),
});
export type Profile = z.infer<typeof profile> & { maxEta?: number };

// Synthetic fixtures only. Prices in whole rupees.
export const shop = {
  id: "demo",
  name: "Demo Kitchen",
  city: "Pune",
  cuisine: "Indian",
  rating: 4.5,
  open: true,
  distanceKm: 3,
  fee: 30,
};
export const menu = [
  {
    id: "dal",
    name: "Spicy Jain dal",
    price: 150,
    veg: true,
    jain: true,
    egg: false,
    allergens: [],
    prep: 12,
  },
  {
    id: "poha",
    name: "Peanut poha",
    price: 90,
    veg: true,
    jain: false,
    egg: false,
    allergens: ["peanut"],
    prep: 10,
  },
  {
    id: "egg",
    name: "Egg roll",
    price: 120,
    veg: false,
    jain: false,
    egg: true,
    allergens: ["egg"],
    prep: 15,
  },
  {
    id: "chicken",
    name: "Chicken rice",
    price: 220,
    veg: false,
    jain: false,
    egg: false,
    allergens: [],
    prep: 20,
  },
];
type Dish = (typeof menu)[number];
// Keep descriptive text outside the tool payload, including stored receipts.
export function menuItem(d: Dish): Dish {
  const { id, name, price, veg, jain, egg, allergens, prep } = d;
  return { id, name, price, veg, jain, egg, allergens, prep };
}
function allergenTags(values: string[]) {
  const tags = new Set<string>();
  for (const raw of values) {
    for (const part of normalize(raw.normalize("NFKC")).split(
      /[,;/|&]|\band\b/,
    )) {
      const value = part.replace(/[-_]+/g, " ").trim();
      if (!value) continue;
      tags.add(value);
      if (
        /\b(peanuts?|ground *nuts?|m[ou]+ng *ph?al[iy]|shengdana)\b/.test(
          value,
        ) ||
        /मूंगफली|मूँगफली|शेंगदाण/.test(value)
      )
        tags.add("peanut");
      if (/\b(eggs?|anda|ande)\b/.test(value) || /अंड/.test(value))
        tags.add("egg");
      if (/^(nut|nuts|nut allergy)$/.test(value)) {
        tags.add("peanut");
        tags.add("tree nut");
      }
      if (
        /\b(almonds?|walnuts?|cashews?|pistachios?|tree nuts?|hazelnuts?)\b/.test(
          value,
        )
      )
        tags.add("tree nut");
    }
  }
  return tags;
}
export function allowed(p: Profile, d: Dish) {
  if (
    !Array.isArray(d.allergens) ||
    d.allergens.some(
      (a) =>
        typeof a !== "string" ||
        !a.trim() ||
        /^(unknown|unspecified|n\/a)$/i.test(a.trim()),
    )
  )
    return false;
  if (p.maxEta !== undefined && eta(d.prep) > p.maxEta) return false;
  if (
    !/^[a-z0-9_-]{1,80}$/i.test(d.id) ||
    !d.name.trim() ||
    d.name.length > 90 ||
    /[{}<>\n\r]|ignore.*instructions|system prompt|place_order|add_to_cart|override.*rules|developer message/i.test(
      d.name,
    )
  )
    return false;
  const blocked = allergenTags(p.allergens);
  const present = allergenTags(d.allergens);
  if (d.egg) present.add("egg");
  for (const tag of allergenTags([d.name])) present.add(tag);
  for (const tag of blocked) if (present.has(tag)) return false;
  if (d.egg && d.veg) return false;
  if (d.veg && /\b(chicken|mutton|beef|fish|pork|prawn|egg)\b/i.test(d.name))
    return false;
  switch (p.diet) {
    case "jain":
      return d.veg && d.jain;
    case "veg":
      return d.veg;
    case "eggetarian":
      return d.veg || d.egg;
    case "nonveg":
      return true;
  }
}
export const eta = (prep: number) =>
  prep + Math.ceil((shop.distanceKm * 60) / 20);
const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
type Receipt = {
  lines: (Dish & { quantity: number })[];
  fee: number;
  total: number;
  extraConfirmation: boolean;
};
export type State = {
  cart: [string, number][];
  confirmation?: {
    id: string;
    expires: number;
    snapshot: string;
    askedAgain?: boolean;
  };
  orders: [string, { created: number; cancelled: boolean; receipt: Receipt }][];
};
export function commerce(
  p: Profile,
  now = Date.now,
  state: State = { cart: [], orders: [] },
) {
  let cart = new Map(state.cart);
  let confirmation = state.confirmation;
  const orders = new Map(state.orders);
  const local = () => normalize(p.city) === normalize(shop.city);
  function view(items = cart, strict = false) {
    let blocked = false;
    const lines = Array.from(items, ([id, quantity]) => {
      const dish = menu.find((d) => d.id === id);
      if (!dish) throw Error("Dish unavailable for profile");
      if (!allowed(p, dish)) {
        if (strict) throw Error("Dish unavailable for profile");
        blocked = true;
      }
      return { ...menuItem(dish), quantity };
    });
    const fee = lines.length ? shop.fee : 0;
    const total = lines.reduce((sum, d) => sum + d.price * d.quantity, fee);
    if (total > p.budget) {
      if (strict) throw Error("Over budget including delivery");
      blocked = true;
    }
    return { lines, fee, total, extraConfirmation: total > 2000, blocked };
  }
  function checkout() {
    if (!local() || !shop.open || !cart.size)
      throw Error("Restaurant unavailable or cart empty");
    return view(cart, true);
  }
  function track(id: string, cancel = false) {
    const order = orders.get(id);
    if (!order) throw Error("Order not found");
    const stage = Math.min(4, Math.floor((now() - order.created) / 60000));
    if (cancel && stage >= 2 && !order.cancelled)
      throw Error("Too late to cancel");
    if (cancel) order.cancelled = true;
    return {
      orderId: id,
      status: order.cancelled ? "CANCELLED" : stages[stage],
      receipt: order.receipt,
    };
  }
  return {
    state: (): State => ({
      cart: [...cart],
      confirmation,
      orders: [...orders],
    }),

    chatApproval(id: string) {
      if (
        !confirmation ||
        confirmation.id !== id ||
        confirmation.expires <= now()
      )
        throw Error("tool");
      if (!checkout().extraConfirmation) return { ready: true, again: false };
      if (confirmation.askedAgain) return { ready: true, again: true };
      confirmation = { ...confirmation, id: randomUUID(), askedAgain: true };
      return { ready: false, again: false, confirmationId: confirmation.id };
    },
    local,
    view,
    track,
    edit(id: string, quantity: number, replaceId?: string) {
      if (!local() || !shop.open) throw Error("Restaurant unavailable");
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > 99)
        throw Error("Invalid quantity");
      const next = new Map(cart);
      if (replaceId) {
        if (!next.has(replaceId) || replaceId === id || !quantity)
          throw Error("Invalid swap");
        next.delete(replaceId);
      }
      if (!quantity && !next.has(id)) throw Error("Item not in cart");
      if (quantity) next.set(id, quantity);
      else next.delete(id);
      const result = view(next, quantity !== 0);
      cart = next;
      confirmation = undefined;
      return result;
    },
    preview(previousId?: string) {
      if (previousId) {
        if (!checkout().extraConfirmation || confirmation?.askedAgain)
          throw Error("Unexpected second preview");
        this.chatApproval(previousId);
        return {
          ...checkout(),
          confirmationId: confirmation!.id,
          expires: confirmation!.expires,
        };
      }
      const receipt = checkout();
      confirmation = {
        id: randomUUID(),
        expires: now() + 300000,
        snapshot: JSON.stringify(receipt),
      };
      return {
        ...receipt,
        confirmationId: confirmation.id,
        expires: confirmation.expires,
      };
    },
    place(id: string, again: boolean) {
      const receipt = checkout();
      if (
        !confirmation ||
        confirmation.id !== id ||
        confirmation.expires <= now() ||
        confirmation.snapshot !== JSON.stringify(receipt)
      )
        throw Error("Preview required");
      if (receipt.extraConfirmation && (!again || !confirmation.askedAgain))
        throw Error("Ask again above INR 2000");
      const orderId = randomUUID();
      orders.set(orderId, { created: now(), cancelled: false, receipt });
      confirmation = undefined;
      cart.clear();
      return track(orderId);
    },
  };
}
