import { escapeHtml, page } from "./page.js";
import type { Plan } from "./subscription.js";

/* Pages Razorpay asks a business website to have. Only the website links to them, never the Android app. */

const updated = '<p class="date">AI Recipe Generator by Devqora. Last updated 22 December 2026.</p>';
const contactLine = (email?: string) => email ? `email <a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>` : "contact Devqora";

export const aboutPage = () => page("About us", `
<p>AI Recipe Generator is made by Devqora. Tell it what's in your kitchen and it writes a recipe you can cook right now, in English and seven Indian languages.</p>
<p><a href="/">Open the app</a></p>
`);

export const contactPage = (email?: string) => page("Contact us", `
<p>For help with recipes, payments, refunds or your Premium code, ${contactLine(email)}.</p>
<p>For a payment question, include your Premium code or the Razorpay payment ID from your receipt.</p>
`);

export const pricingPage = (freeRecipes: number, plans: Plan[]) => page("Pricing", `
<ul>
  <li><b>Free:</b> ${freeRecipes} recipes in total. Photo scan, cooking mode and saved recipes are always free.</li>
  ${plans.map(p => `<li><b>Premium, ${p.id}:</b> ${escapeHtml(p.price)} per ${p.id === "monthly" ? "month" : "year"} for unlimited recipes.</li>`).join("\n  ")}
</ul>
<p>Premium renews automatically until you cancel. See the <a href="/terms">terms</a> and the <a href="/refunds">cancellation and refund policy</a>.</p>
`);

export const termsPage = (email?: string) => page("Terms and conditions", `${updated}
<h2>The service</h2>
<p>AI Recipe Generator uses AI to write recipes from the ingredients you enter. Recipes, nutrition values and allergen notes can be wrong. Check every ingredient and label, and cook food safely, especially if you have an allergy or a medical condition.</p>
<h2>Premium</h2>
<p>Premium gives you unlimited recipes. You pay on this website through Razorpay, monthly or yearly at the price shown before you pay. It renews automatically until you cancel.</p>
<p>After you pay you get a Premium code, which works on your own devices. Keep it private. We may stop a code that is shared publicly or resold.</p>
<h2>Fair use</h2>
<p>Don't use the app to break the law, produce harmful content, or overload or copy the service. We limit how quickly recipes can be made.</p>
<h2>Changes</h2>
<p>We may change the app or these terms, and will update the date above. A price change never applies to time you have already paid for.</p>
<h2>Contact</h2>
<p>For questions, ${contactLine(email)}.</p>
`);

export const refundsPage = (email?: string) => page("Cancellation and refund policy", `${updated}
<h2>Cancelling</h2>
<p>Cancel any time in the app under Profile > Premium, or in your UPI app's AutoPay settings. You keep Premium until the end of the time you paid for, and you won't be charged again.</p>
<h2>Refunds</h2>
<p>Time that has already started isn't refunded when you cancel. We do refund a payment that was charged twice, charged after you cancelled, or charged without Premium working. Ask within 7 days of the payment and ${contactLine(email)}. Approved refunds go back to the original payment method, usually within 5 to 7 working days.</p>
<p>This doesn't limit any refund the law gives you.</p>
`);
