import { Platform } from "react-native";
import {
  ErrorCode, fetchProducts, finishTransaction, getAvailablePurchases, initConnection, purchaseErrorListener, purchaseUpdatedListener, requestPurchase,
  type ProductSubscriptionAndroid, type Purchase,
} from "expo-iap";

/** Google Play purchases. The web build uses billing.web.ts instead, because browsers can't reach the Play Store. */
export type Plan = { id: string; offerToken: string; price: string; unit: "week" | "month" | "year"; count: number };
export type StorePurchase = { token: string; pending: boolean; acknowledge: () => Promise<void> };

export const canBuy = Platform.OS === "android";

let connection: Promise<unknown> | null = null;
function connect() {
  connection ??= initConnection().catch(error => { connection = null; throw error; });
  return connection;
}

function toStorePurchase(p: Purchase): StorePurchase | null {
  if (!p.purchaseToken) return null;
  return {
    token: p.purchaseToken, pending: p.purchaseState === "pending",
    // Google refunds a purchase that the app doesn't acknowledge within three days.
    acknowledge: async () => { if (!("isAcknowledgedAndroid" in p && p.isAcknowledgedAndroid)) await finishTransaction({ purchase: p, isConsumable: false }); },
  };
}

const PERIOD = { W: "week", M: "month", Y: "year" } as const;

/** The auto-renewing plans of the subscription, with prices as Google Play shows them for this person's country. */
export async function loadPlans(productId: string): Promise<Plan[]> {
  await connect();
  const products = (await fetchProducts({ skus: [productId], type: "subs" }) ?? []) as ProductSubscriptionAndroid[];
  const offers = products.find(p => p.id === productId)?.subscriptionOffers ?? [];
  const plans = offers.flatMap((o): Plan[] => {
    const phases = o.pricingPhasesAndroid?.pricingPhaseList ?? [];
    const period = /^P(1W|\d+[MY])$/.exec(phases[0]?.billingPeriod ?? "");
    // One phase that repeats forever is the plain plan. Trials and intro prices have more phases and need their own wording.
    // Google Play also allows a four-week plan, which the screen has no wording for.
    if (!period || phases.length !== 1 || phases[0].recurrenceMode !== 1 || !o.offerTokenAndroid) return [];
    return [{ id: o.id, offerToken: o.offerTokenAndroid, price: phases[0].formattedPrice, unit: PERIOD[period[1].slice(-1) as "W" | "M" | "Y"], count: parseInt(period[1], 10) }];
  });
  // Google Play returns plans in no fixed order; show the shortest first.
  const months = (p: Plan) => p.count * { week: 0.25, month: 1, year: 12 }[p.unit];
  return plans.sort((a, b) => months(a) - months(b));
}

/** Opens Google Play's payment sheet. Resolves to null if the person closes it. */
export async function buy(productId: string, plan: Plan): Promise<StorePurchase | null> {
  await connect();
  return new Promise((resolve, reject) => {
    const subs = [
      purchaseUpdatedListener(p => { if (p.productId === productId) settle(() => resolve(toStorePurchase(p))); }),
      purchaseErrorListener(fail),
    ];
    function settle(done: () => void) { subs.forEach(x => x?.remove()); done(); }
    function fail(error: { code?: unknown; message?: string }) {
      settle(() => error.code === ErrorCode.UserCancelled ? resolve(null) : reject(new Error(error.message || "Google Play error")));
    }
    requestPurchase({
      type: "subs",
      request: { google: { skus: [productId], subscriptionOffers: [{ sku: productId, offerToken: plan.offerToken }] } },
    }).catch(fail);
  });
}

/** The subscription this Google account already has, if any. */
export async function findPurchase(productId: string): Promise<StorePurchase | null> {
  await connect();
  const mine = (await getAvailablePurchases()).find(p => p.productId === productId);
  return mine ? toStorePurchase(mine) : null;
}
