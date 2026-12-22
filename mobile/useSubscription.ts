import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { buy as buyPlan, canBuy, findPurchase, type Plan, type StorePurchase } from "./billing";

const KEY = "ai-recipe-generator-subscription-v1";

/** The server's answer about this install. "unverified" means Google couldn't be asked, so access is kept. */
type Status = {
  enabled: boolean; productId: string; freeLimit: number; used: number;
  state: "active" | "pending" | "none" | "unverified"; expiresAt: string | null; willRenew: boolean;
};
type Stored = { installId: string; used: number; token: string; status: Status | null };
export type PurchaseResult = "active" | "pending" | "unconfirmed" | "none" | "cancelled";

const randomId = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

/** Free recipe count and Premium status. The server decides; the last answer is kept for when it can't be reached. */
export function useSubscription(serverUrl: string) {
  const [data, setData] = useState<Stored>({ installId: "", used: 0, token: "", status: null });
  const ref = useRef(data);
  const ready = useRef<Promise<void> | null>(null);
  const url = useRef(serverUrl);
  url.current = serverUrl;

  function update(patch: Partial<Stored>) {
    ref.current = { ...ref.current, ...patch };
    setData(ref.current);
    AsyncStorage.setItem(KEY, JSON.stringify(ref.current)).catch(() => {});
  }
  function load() {
    ready.current ??= (async () => {
      let stored: Partial<Stored> = {};
      try { stored = JSON.parse(await AsyncStorage.getItem(KEY) || "{}"); } catch { /* unreadable: start again */ }
      update({ ...stored, installId: stored.installId || randomId() });
    })();
    return ready.current;
  }
  async function headers(): Promise<Record<string, string>> {
    await load();
    const { installId, token } = ref.current;
    return { "x-install-id": installId, ...(token ? { "x-purchase-token": token } : {}) };
  }

  /** Asks the server again. Returns null if it can't be reached. */
  async function refresh(): Promise<Status | null> {
    try {
      const r = await fetch(`${url.current}/api/subscription`, { headers: await headers() });
      if (!r.ok) return null;
      const status: Status = await r.json();
      update({ status, used: Math.max(ref.current.used, status.used) });
      return status;
    } catch { return null; }
  }
  async function apply(purchase: StorePurchase): Promise<PurchaseResult> {
    update({ token: purchase.token });
    const status = await refresh();
    if (status?.state === "active") {
      await purchase.acknowledge().catch(error => console.warn("Will acknowledge the purchase next time:", error));
      return "active";
    }
    if (purchase.pending || status?.state === "pending") return "pending";
    return !status || status.state === "unverified" ? "unconfirmed" : "none";
  }
  /** Looks up what this Google account owns and has the server check it. */
  async function restore(): Promise<PurchaseResult> {
    const productId = ref.current.status?.productId;
    if (!productId || !canBuy) return "none";
    const purchase = await findPurchase(productId);
    if (purchase) return apply(purchase);
    if (ref.current.token) { update({ token: "" }); await refresh(); }
    return "none";
  }
  async function buy(plan: Plan): Promise<PurchaseResult> {
    const purchase = await buyPlan(ref.current.status!.productId, plan);
    return purchase ? apply(purchase) : "cancelled";
  }
  async function sync() {
    const status = await refresh();
    if (status?.enabled) await restore().catch(error => console.warn("Couldn't read purchases from Google Play:", error));
  }

  useEffect(() => {
    sync();
    // Payments, renewals and cancellations can happen in Google Play while the app is in the background.
    const sub = AppState.addEventListener("change", state => { if (state === "active") sync(); });
    return () => sub.remove();
  }, [serverUrl]);

  const { status, used } = data;
  const enabled = !!status?.enabled;
  const premium = enabled && (status.state === "active" || (status.state === "unverified" && !!data.token));
  const freeLimit = status?.freeLimit ?? 0;
  return {
    enabled, premium, freeLimit, left: Math.max(0, freeLimit - used),
    productId: status?.productId ?? "", expiresAt: status?.expiresAt ?? null, willRenew: !!status?.willRenew,
    /** True when the next recipe needs a subscription. */
    blocked: enabled && !premium && used >= freeLimit,
    headers, buy, restore,
    /** Call after each recipe that was made. */
    countRecipe() { if (enabled && !premium) update({ used: ref.current.used + 1 }); else if (!status) refresh(); },
    /** Call when the server says the free recipes are gone. */
    async reachedLimit() { const now = await refresh(); if (now) update({ used: Math.max(ref.current.used, now.freeLimit) }); },
  };
}
export type Subscription = ReturnType<typeof useSubscription>;
