import { JWT } from "google-auth-library";
import { z } from "zod";

/** What Google Play says about one purchase. "unverified" means Google could not be asked, not that the purchase is bad. */
export type Entitlement = {
  state: "active" | "pending" | "none" | "unverified";
  expiresAt: string | null;
  willRenew: boolean;
};
export type PurchaseLookup = (purchaseToken: string) => Promise<Entitlement>;

export const NOT_SUBSCRIBED: Entitlement = { state: "none", expiresAt: null, willRenew: false };

const playPurchase = z.object({
  subscriptionState: z.string().default(""),
  lineItems: z.array(z.object({
    productId: z.string().default(""),
    expiryTime: z.string().optional(),
    autoRenewingPlan: z.object({ autoRenewEnabled: z.boolean().default(false) }).optional(),
  })).default([]),
});

/** Turns a purchases.subscriptionsv2 answer into access. A cancelled plan stays active until the paid time runs out. */
export function readPlayPurchase(raw: unknown, productId: string, now = Date.now()): Entitlement {
  const purchase = playPurchase.parse(raw);
  const item = purchase.lineItems.find(x => x.productId === productId);
  if (!item) return NOT_SUBSCRIBED;
  if (purchase.subscriptionState === "SUBSCRIPTION_STATE_PENDING") return { ...NOT_SUBSCRIBED, state: "pending" };
  const paid = ["SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "SUBSCRIPTION_STATE_CANCELED"].includes(purchase.subscriptionState);
  if (!paid || !item.expiryTime || Date.parse(item.expiryTime) <= now) return NOT_SUBSCRIBED;
  return { state: "active", expiresAt: item.expiryTime, willRenew: item.autoRenewingPlan?.autoRenewEnabled ?? false };
}

/** Asks the Google Play Developer API about a purchase, signed in as the service account from Play Console. */
export function createPlayLookup(options: { serviceAccountJson: string; packageName: string; productId: string }): PurchaseLookup {
  const key = z.object({ client_email: z.string(), private_key: z.string() }).parse(JSON.parse(options.serviceAccountJson));
  const auth = new JWT({ email: key.client_email, key: key.private_key, scopes: ["https://www.googleapis.com/auth/androidpublisher"] });
  return async purchaseToken => {
    const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(options.packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
    const { token } = await auth.getAccessToken();
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
    // 400, 404 and 410 mean the token is malformed, unknown or long expired. Anything else is a problem on our side or Google's.
    if ([400, 404, 410].includes(r.status)) return NOT_SUBSCRIBED;
    if (!r.ok) throw new Error(`Google Play answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return readPlayPurchase(await r.json(), options.productId);
  };
}

const ACTIVE_CACHE_MS = 10 * 60_000;
const OTHER_CACHE_MS = 30_000;

/** Remembers answers for a short time, so generating a recipe doesn't wait on Google every time. */
export function cachedLookup(lookup: PurchaseLookup, now: () => number = Date.now): PurchaseLookup {
  const cache = new Map<string, { value: Entitlement; until: number }>();
  return async token => {
    const hit = cache.get(token);
    if (hit && hit.until > now()) return hit.value;
    try {
      const value = await lookup(token);
      const expires = value.expiresAt ? Date.parse(value.expiresAt) : Infinity;
      if (cache.size >= 10_000) cache.clear();
      cache.set(token, { value, until: Math.min(expires, now() + (value.state === "active" ? ACTIVE_CACHE_MS : OTHER_CACHE_MS)) });
      return value;
    } catch (error) {
      console.error("Subscription check failed:", error);
      // Someone who paid must not be locked out because Google or our setup has a problem.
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
