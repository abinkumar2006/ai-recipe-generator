const escapeHtml = (v: string) => v.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** The public privacy policy, linked from the app and from Google Play. Keep it in step with what the app and server really do. */
export function privacyPage(contactEmail?: string): string {
  const email = contactEmail ? escapeHtml(contactEmail) : "";
  const contact = email ? `email <a href="mailto:${email}">${email}</a>` : "use the developer contact email on the app's Google Play page";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy policy - AI Recipe Generator</title>
<style>
  body { margin: 0; background: #08080C; color: #D9D9E3; font: 16px/1.6 system-ui, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 40px 20px 64px; }
  h1 { color: #fff; font-size: 30px; line-height: 1.2; margin: 0 0 8px; }
  h2 { color: #fff; font-size: 19px; margin: 32px 0 8px; }
  a { color: #C9BBFF; }
  li { margin: 6px 0; }
  .date { color: #A3A3B8; margin: 0 0 24px; }
</style>
</head>
<body><main>
<h1>Privacy policy</h1>
<p class="date">AI Recipe Generator by Devqora. Last updated 22 December 2026.</p>
<p>AI Recipe Generator turns the ingredients you have into recipes. You don't need an account. The app has no ads and no analytics or tracking tools.</p>

<h2>What the app sends, and why</h2>
<ul>
  <li><b>Ingredients and preferences.</b> When you ask for a recipe, your ingredients, cuisine, meal, diet, servings, difficulty, time limit, language and anything you list under "Avoid" go to our server and on to our AI provider, Groq, to write the recipe. What you type under "Avoid" could reveal an allergy, so only include what you want used.</li>
  <li><b>Photos you choose.</b> If you take or pick a photo of ingredients, that photo goes to our server and on to Groq to identify the food in it. We don't save the photo. The app can't see your other photos.</li>
  <li><b>Dish pictures.</b> To show a picture of a recipe, the app sends a short description of the dish to Pollinations, an image generation service. Like any website, Pollinations also receives your IP address.</li>
  <li><b>Reports.</b> If you report a recipe, we receive the recipe and the reason you picked, without your name.</li>
  <li><b>Free recipe count.</b> The app makes a random install ID and sends it to our server, which counts the free recipes made with it. It isn't linked to your name, your Google account or your phone's own identifiers.</li>
  <li><b>Premium subscription.</b> Google Play handles the payment, so we never see your card or bank details. The app sends our server the purchase token from Google Play, and our server asks Google whether the subscription is active.</li>
  <li><b>Technical data.</b> Our server uses your IP address to limit how many requests one connection can make, and our hosting provider, Render, may keep it briefly in its logs.</li>
</ul>

<h2>What stays on your phone</h2>
<p>Your name in the app, saved recipes, recent recipes, shopping list, preferences and language are stored on your device, along with the install ID, your free recipe count and your Premium status. We don't receive your name, saved recipes or shopping list. If backup is on in your Android settings, Google may include this data in your device backup.</p>

<h2>Permissions</h2>
<p>The camera is used only when you tap Camera to photograph ingredients. You can refuse and type your ingredients instead.</p>

<h2>Who receives data</h2>
<p>We don't sell your data. We share it only with the services that make the app work:</p>
<ul>
  <li>Groq (AI recipes and photo recognition): <a href="https://groq.com/privacy-policy">privacy policy</a></li>
  <li>Pollinations (dish pictures): <a href="https://pollinations.ai">pollinations.ai</a></li>
  <li>Google Play (payments and subscription checks): <a href="https://policies.google.com/privacy">privacy policy</a></li>
  <li>Render (server hosting): <a href="https://render.com/privacy">privacy policy</a></li>
</ul>

<h2>How long data is kept</h2>
<p>Our server handles recipe requests and photos in memory and doesn't store them in a database. The free recipe count for an install ID is also kept only in memory and is lost when the server restarts. Google's answer about a subscription is reused for up to 10 minutes. Groq says it doesn't keep requests by default, but may keep some for up to 30 days to fix errors or investigate abuse. Reports and technical logs are kept in our hosting provider's logs for a limited time and are then deleted.</p>

<h2>Deleting your data</h2>
<p>To delete everything stored on your phone, clear the app's storage in Android settings or uninstall the app. To ask about or delete a report you sent, contact us.</p>

<h2>Security</h2>
<p>Data is sent over encrypted (HTTPS) connections. No system is perfectly secure, so please don't put personal details in ingredient lists or photos.</p>

<h2>Children</h2>
<p>The app is not directed at children under 13, and we don't knowingly collect their data.</p>

<h2>Changes and contact</h2>
<p>If this policy changes, we'll update this page and the date above. For privacy questions, ${contact}.</p>
</main></body>
</html>`;
}
