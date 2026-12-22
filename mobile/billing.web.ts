import type { Plan, StorePurchase } from "./billing";

/** The browser has no Google Play, so nothing can be bought here. See billing.ts for the Android version. */
export const canBuy = false;
export async function loadPlans(_productId: string): Promise<Plan[]> { return []; }
export async function buy(_productId: string, _plan: Plan): Promise<StorePurchase | null> { return null; }
export async function findPurchase(_productId: string): Promise<StorePurchase | null> { return null; }
