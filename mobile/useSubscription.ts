import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { pay } from "./pay";

const KEY = "ai-recipe-generator-subscription-v1";
const CONFIRM_TRIES = 5;
const CONFIRM_WAIT_MS = 3500;

export type PlanId = "monthly" | "yearly";
export type Plan = { id: PlanId; price: string };
/** The server's answer about this install. "unverified" means Razorpay couldn't be asked, so access is kept. */
type Status = {
  enabled: boolean; plans: Plan[]; freeLimit: number; used: number;
  state: "active" | "pending" | "none" | "unverified"; expiresAt: string | null; willRenew: boolean;
};
type Stored = { installId: string; used: number; code: string; cancelled: boolean; status: Status | null };
export type SubscribeResult = "active" | "pending" | "unconfirmed" | "none" | "closed";

const randomId = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

/** Free recipe count and Premium status. The server decides; the last answer is kept for when it can't be reached. */
export function useSubscription(serverUrl: string) {
  const [data, setData] = useState<Stored>({ installId: "", used: 0, code: "", cancelled: false, status: null });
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
  async function headers(code = ref.current.code): Promise<Record<string, string>> {
    await load();
    // Read again: load() may just have brought back a saved code.
    const premiumCode = code || ref.current.code;
    return { "x-install-id": ref.current.installId, ...(premiumCode ? { "x-premium-code": premiumCode } : {}) };
  }
  async function ask(code?: string): Promise<Status | null> {
    try {
      const r = await fetch(`${url.current}/api/subscription`, { headers: await headers(code) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }
  /** Asks the server again. Returns null if it can't be reached. */
  async function refresh(): Promise<Status | null> {
    const status = await ask();
    if (status) update({ status, used: Math.max(ref.current.used, status.used) });
    return status;
  }

  /** Switches Premium on with a code from the website. A code that doesn't work leaves everything as it was. */
  async function activate(code: string): Promise<SubscribeResult> {
    const status = await ask(code);
    if (!status || status.state === "unverified") return "unconfirmed";
    if (status.state !== "none") update({ code, cancelled: false, status });
    return status.state;
  }
  /** Website only: takes the payment, then waits a little for Razorpay to confirm it. */
  async function subscribe(plan: PlanId): Promise<SubscribeResult> {
    // Keep the code from the start: paying in a UPI app can make the browser reload this page. It does nothing until it's paid.
    const approved = await pay(url.current, plan, code => update({ code, cancelled: false }));
    if (!approved) return (await refresh())?.state === "active" ? "active" : "closed";
    for (let i = 0; i < CONFIRM_TRIES; i++) {
      if (i) await wait(CONFIRM_WAIT_MS);
      const status = await refresh();
      if (status?.state === "active") return "active";
    }
    return ref.current.status?.state === "pending" ? "pending" : "unconfirmed";
  }
  async function cancel() {
    const r = await fetch(`${url.current}/api/subscription/cancel`, { method: "POST", headers: await headers() });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error);
    // Razorpay reports the plan as active until the paid time ends, so remember that it won't renew.
    update({ cancelled: true });
  }

  useEffect(() => {
    refresh();
    // A payment can be confirmed, or a plan can end, while the app is in the background.
    const sub = AppState.addEventListener("change", state => { if (state === "active") refresh(); });
    return () => sub.remove();
  }, [serverUrl]);

  const { status, used, code } = data;
  const enabled = !!status?.enabled;
  const premium = enabled && !!code && (status.state === "active" || status.state === "unverified");
  const freeLimit = status?.freeLimit ?? 0;
  return {
    enabled, premium, freeLimit, left: Math.max(0, freeLimit - used), plans: status?.plans ?? [], code,
    expiresAt: status?.expiresAt ?? null, willRenew: !!status?.willRenew && !data.cancelled,
    /** True when the next recipe needs a subscription. */
    blocked: enabled && !premium && used >= freeLimit,
    headers: () => headers(), refresh, activate, subscribe, cancel,
    /** Call after each recipe that was made. */
    countRecipe() { if (enabled && !premium) update({ used: ref.current.used + 1 }); else if (!status) refresh(); },
    /** Call when the server says the free recipes are gone. */
    async reachedLimit() { const now = await refresh(); if (now) update({ used: Math.max(ref.current.used, now.freeLimit) }); },
  };
}
export type Subscription = ReturnType<typeof useSubscription>;
