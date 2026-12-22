# AI Recipe Generator (v4.1)

Developed by **Devqora** and team.

Expo React Native app (Android + iOS) plus a web version, with an Express backend that uses **Groq** (default) or OpenAI. Turn what's in your kitchen into a recipe, scan ingredients from a photo, cook step by step with voice, and keep favourites and a shopping list on the device.

## Features
- AI recipe generation from your ingredients, with cuisine, meal, diet, difficulty, **max cooking time**, servings and allergies/avoid list
- **"Try another"** gives a clearly different recipe for the same ingredients
- Ingredient recognition from a **camera photo or gallery**, with "add to list" or "replace list"
- **Step-by-step cooking mode** with a progress bar and per-step read-aloud
- Saved recipes with **search and delete** (works offline)
- **Recently generated** history on the home screen
- **Smart shopping list**: merges several recipes, skips what you already have, saved on the device, shareable
- **Share a recipe** as text to WhatsApp, notes, etc.
- **Server settings inside the app**: point an installed APK/iPhone app at any backend without rebuilding
- Profile defaults (diet, cuisine, servings, always-avoid) applied to new recipes

## 1. Run the backend
```bash
cd backend
npm install
cp .env.example .env      # then put your Groq key in GROQ_API_KEY (free at console.groq.com/keys)
npm run dev               # web app at http://localhost:4000, health at /health
npm test
```
Groq models used: `openai/gpt-oss-120b` for recipes, `qwen/qwen3.8-27b` for photo scanning (change with GROQ_MODEL / GROQ_VISION_MODEL). To use OpenAI instead set `OPENAI_API_KEY` and `AI_PROVIDER=openai`.
Never put an API key in the mobile app, the web page or an `EXPO_PUBLIC_` variable: it lives only on the server.

Optional: set `APP_API_TOKEN` to a long random string and enter the same value in the app under Profile > Server settings, so strangers can't use your OpenAI credit.

### Host it (so the phone app works anywhere)
- **Render**: push this folder to GitHub, then New > Blueprint; `render.yaml` is included. Add `GROQ_API_KEY` in the dashboard. The service URL is your public demo link and the address to put in the Android app.
- **Any Docker host**: `docker build -t recipe-api backend && docker run -p 4000:4000 --env-file backend/.env recipe-api`

## 2. Run the app
```bash
cd mobile
npm install
npx expo start            # scan the QR code with Expo Go (Android or iPhone)
```
In the app open **Profile > Server settings** and enter the backend address:
- Android emulator: `http://10.0.2.2:4000`
- Phone on the same Wi-Fi: `http://YOUR-PC-IP:4000` (allow Node through the firewall)
- Hosted: `https://your-api.onrender.com`

### Update the web version
The site at `/` is the Expo app built for the web. After changing `mobile/App.tsx` run `cd mobile && npm run build:web`, then re-add the phone-width styles at the top of `backend/public/index.html` (see git history) and commit.

## 3. Build installable apps
### Android APK (no account needed)
```bash
cd mobile
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk
```
Or in the cloud: `npx eas-cli build -p android --profile preview` (free Expo account).
For Google Play, build a signed bundle with your upload key: `./gradlew bundleRelease -Pandroid.injected.signing.store.file=... -Pandroid.injected.signing.store.password=... -Pandroid.injected.signing.key.alias=... -Pandroid.injected.signing.key.password=...`. Never commit the key.

### iOS
Apple only lets signed apps onto an iPhone, so pick one:
1. **Expo Go (free, fastest)**: `npx expo start`, scan the QR with the iPhone camera.
2. **TestFlight / App Store**: needs an Apple Developer account ($99/year). `npx eas-cli build -p ios --profile production` then `npx eas-cli submit -p ios`. EAS builds in the cloud, so no Mac is needed.
3. **Ad-hoc install link**: `npx eas-cli build -p ios --profile preview` (also needs the developer account; register the iPhone with `npx eas-cli device:create`).

## 4. Premium subscription
Each person gets `FREE_RECIPES` recipes (10) in total, then the app offers a Google Play subscription. It is off until these steps are done, so nobody is asked to pay before they can:
1. In Play Console, set up a payments profile and upload a build of the app to a test track.
2. Under Monetize > Products > Subscriptions, create a subscription with the product id `premium`. Add two auto-renewing base plans, monthly at ₹99 and yearly at ₹499, and activate both. The app shows every active plan and its price by itself, so changing them needs no app update.
3. In Google Cloud, enable the **Google Play Android Developer API**, create a service account and download its JSON key. In Play Console > Users and permissions, invite the service account's email and allow it to view financial data and manage orders and subscriptions.
4. On the server, set `GOOGLE_SERVICE_ACCOUNT_JSON` to the whole JSON key and `SUBSCRIPTION_ENABLED=true`.
5. Add your Gmail address under Play Console > License testing, install the app from the test track and buy Premium. License testers aren't charged.

The app keeps its own count of free recipes, and the server keeps one in memory that resets when it restarts. Clearing the app's data therefore gives someone their free recipes again; closing that gap needs a database.

## API
- `GET /health`
- `POST /api/recipes/generate` `{ ingredients: string[], preferences?: { cuisine, mealType, diet, servings, difficulty, maxMinutes, avoid, avoidTitles } }`
- `POST /api/ingredients/detect` `{ imageBase64, mimeType }`
- `POST /api/reports` `{ reason, recipe }` (logged as `RECIPE_REPORT`)
- `GET /api/subscription` with `x-install-id` and, for subscribers, `x-purchase-token` (free recipes used and Premium status)
- `GET /privacy` (privacy policy page)
Send `x-app-token` when the server sets `APP_API_TOKEN`.

## Before a public launch
Real authentication and per-user quotas, a hosted database if you want sync across devices, crash reporting. Set `CONTACT_EMAIL` on the server so the privacy policy at `/privacy` shows it. Nutrition values are AI estimates; users must verify allergens and food safety.
