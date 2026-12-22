import { z } from "zod";

/** What Razorpay says about one subscription. "unverified" means Razorpay could not be asked, not that the code is bad. */
export type Entitlement = {
  state: "active" | "pending" | "none" | "unverified";
  expiresAt: string | null;
  willRenew: boolean;
};
export type CodeLookup = (code: string) => Promise<Entitlement>;

export const NOT_SUBSCRIBED: Entitlement = { state: "none", expiresAt: null, willRenew: false };

/** A subscriber's Premium code is their Razorpay subscription id: long, random, and only useful once it is paid for. */
export const isCode = (code: string) => /^sub_[A-Za-z0-9]{14}$/.test(code);

const APP_NOTE = "ai-recipe-generator";
const FIRST_CHARGE_MS = 3 * 24 * 3600_000;

const razorpaySubscription = z.object({
  status: z.string(),
  current_end: z.number().nullish(),
  created_at: z.number().default(0),
  paid_count: z.number().default(0),
  remaining_count: z.number().default(0),
  /** Razorpay sends [] instead of {} when there are no notes. */
  notes: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).default({}),
});

/** Turns a Razorpay subscription into access. */
export function readSubscription(raw: unknown, now = Date.now()): Entitlement {
  const sub = razorpaySubscription.parse(raw);
  // The same Razorpay account may sell other things.
  if (Array.isArray(sub.notes) || sub.notes.app !== APP_NOTE) return NOT_SUBSCRIBED;
  const paidUntil = sub.current_end ? sub.current_end * 1000 : 0;
  const expiresAt = paidUntil ? new Date(paidUntil).toISOString() : null;
  switch (sub.status) {
    case "active": return { state: "active", expiresAt, willRenew: sub.remaining_count > 0 };
    // A renewal failed and Razorpay is still retrying it.
    case "pending": return { state: "active", expiresAt: null, willRenew: true };
    // The customer approved the payment, but the first charge can take a day to go through.
    case "authenticated": return now - sub.created_at * 1000 < FIRST_CHARGE_MS ? { state: "active", expiresAt: null, willRenew: true } : NOT_SUBSCRIBED;
    case "created": return { ...NOT_SUBSCRIBED, state: "pending" };
    // Ended or stopped early: the time already paid for still counts.
    case "cancelled": case "completed": case "paused":
      return sub.paid_count > 0 && paidUntil > now ? { state: "active", expiresAt, willRenew: false } : NOT_SUBSCRIBED;
    default: return NOT_SUBSCRIBED;
  }
}

export type PlanId = "monthly" | "yearly";
export type Plan = { id: PlanId; price: string };
/** Ten years, the longest Razorpay keeps charging. */
const CYCLES: Record<PlanId, number> = { monthly: 120, yearly: 10 };

const razorpayPlan = z.object({ item: z.object({ amount: z.number(), currency: z.string() }) });
const PRICE_CACHE_MS = 3600_000;

export function createRazorpay(options: { keyId: string; keySecret: string; baseUrl: string; plans: Record<PlanId, string> }) {
  const auth = `Basic ${Buffer.from(`${options.keyId}:${options.keySecret}`).toString("base64")}`;
  const call = (path: string, body?: unknown) => fetch(`${options.baseUrl}${path}`, {
    method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000),
    headers: { Authorization: auth, ...(body ? { "Content-Type": "application/json" } : {}) },
  });
  async function json(r: Response) {
    if (!r.ok) throw new Error(`Razorpay answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
  async function lookup(code: string): Promise<Entitlement> {
    const r = await call(`/subscriptions/${code}`);
    return r.status === 400 || r.status === 404 ? NOT_SUBSCRIBED : readSubscription(await json(r));
  }
  let prices: { value: Plan[]; until: number } | null = null;

  return {
    lookup,
    /** The plans with the prices set in Razorpay, so the app never shows a different amount from the one charged. */
    async plans(): Promise<Plan[]> {
      if (prices && prices.until > Date.now()) return prices.value;
      const value = await Promise.all((["monthly", "yearly"] as const).map(async id => {
        const { item } = razorpayPlan.parse(await json(await call(`/plans/${options.plans[id]}`)));
        const price = new Intl.NumberFormat("en-IN", { style: "currency", currency: item.currency, minimumFractionDigits: item.amount % 100 ? 2 : 0 }).format(item.amount / 100);
        return { id, price };
      }));
      prices = { value, until: Date.now() + PRICE_CACHE_MS };
      return value;
    },
    /** Starts an unpaid subscription. The customer approves the payment in Razorpay's checkout. */
    async create(plan: PlanId): Promise<{ code: string; keyId: string }> {
      const sub = z.object({ id: z.string() }).parse(await json(await call("/subscriptions", {
        plan_id: options.plans[plan], total_count: CYCLES[plan], customer_notify: true, notes: { app: APP_NOTE },
      })));
      return { code: sub.id, keyId: options.keyId };
    },
    /** Stops renewal. Access lasts until the paid time ends. */
    async cancel(code: string) {
      if ((await lookup(code)).state !== "active") throw new Error("There is no active subscription to cancel.");
      const atEnd = await call(`/subscriptions/${code}/cancel`, { cancel_at_cycle_end: true });
      // Razorpay refuses this before the first charge, when no paid time is running. Stop it at once instead.
      if (atEnd.status === 400 && !(await lookup(code)).expiresAt) await json(await call(`/subscriptions/${code}/cancel`, { cancel_at_cycle_end: false }));
      else await json(atEnd);
    },
  };
}

const ACTIVE_CACHE_MS = 10 * 60_000;
const OTHER_CACHE_MS = 3_000;

/** Remembers answers for a short time, so generating a recipe doesn't wait on Razorpay every time. */
export function cachedLookup(lookup: CodeLookup, now: () => number = Date.now): CodeLookup {
  const cache = new Map<string, { value: Entitlement; until: number }>();
  return async code => {
    const hit = cache.get(code);
    if (hit && hit.until > now()) return hit.value;
    try {
      const value = await lookup(code);
      const expires = value.expiresAt ? Date.parse(value.expiresAt) : Infinity;
      if (cache.size >= 10_000) cache.clear();
      cache.set(code, { value, until: Math.min(expires, now() + (value.state === "active" ? ACTIVE_CACHE_MS : OTHER_CACHE_MS)) });
      return value;
    } catch (error) {
      console.error("Subscription check failed:", error);
      // Someone who paid must not be locked out because Razorpay or our setup has a problem.
      return { ...NOT_SUBSCRIBED, state: "unverified" };
    }
  };
}

/**
 * Counts free recipes per person. Counts live in memory and are lost when the server restarts, so the app keeps
 * its own count too and stops at the limit by itself; this one covers callers that skip the app's check.
 */
export class FreeUsage {
  private counts = new Map<string, number>();
  constructor(readonly limit: number, private maxPeople = 50_000) {}

  used(person: string) { return this.counts.get(person) ?? 0; }

  /** Takes one free recipe, or returns false if none are left. */
  take(person: string) {
    const used = this.used(person);
    if (used >= this.limit) return false;
    if (!this.counts.has(person) && this.counts.size >= this.maxPeople) this.counts.delete(this.counts.keys().next().value!);
    this.counts.set(person, used + 1);
    return true;
  }

  /** Gives a recipe back when generating it failed. */
  giveBack(person: string) { this.counts.set(person, Math.max(0, this.used(person) - 1)); }
}
