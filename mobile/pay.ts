import type { PlanId } from "./useSubscription";

/** Phones don't take payments: Google Play forbids any payment in the app that isn't its own. See pay.web.ts for the website. */
export const canPay = false;
export async function pay(_serverUrl: string, _plan: PlanId, _onStart: (code: string) => void): Promise<boolean> { return false; }
