import type { PlanId } from "./useSubscription";

/** Website payments with Razorpay Checkout, by UPI or card. */
export const canPay = true;

type Checkout = new (options: Record<string, unknown>) => { open: () => void };
const checkoutClass = () => (window as unknown as { Razorpay?: Checkout }).Razorpay;

let loading: Promise<void> | null = null;
function loadCheckout() {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => { loading = null; script.remove(); reject(new Error("Razorpay didn't load.")); };
    document.head.appendChild(script);
  });
  return loading;
}

/** Resolves to true once the payment is approved, or false if the person closes the checkout. onStart gets the Premium code first. */
export async function pay(serverUrl: string, plan: PlanId, onStart: (code: string) => void): Promise<boolean> {
  const [r] = await Promise.all([
    fetch(`${serverUrl}/api/subscription/checkout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan }) }),
    loadCheckout(),
  ]);
  const { code, keyId, error } = await r.json();
  if (!r.ok) throw new Error(error);
  onStart(code);
  const Razorpay = checkoutClass()!;
  return new Promise(resolve => new Razorpay({
    key: keyId, subscription_id: code, name: "AI Recipe Generator", description: `Premium, ${plan}`, theme: { color: "#7C5CFA" },
    // The server asks Razorpay about the payment itself, so nothing in this answer has to be trusted.
    handler: () => resolve(true),
    modal: { ondismiss: () => resolve(false) },
  }).open());
}
