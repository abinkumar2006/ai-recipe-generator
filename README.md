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
Each person gets `FREE_RECIPES` recipes (10) in total, then needs Premium. People pay on the website through Razorpay, by UPI or card, and get a Premium code (their Razorpay subscription id) that also unlocks the Android app. It is off until these steps are done:
1. In the [Razorpay Dashboard](https://dashboard.razorpay.com), make sure Subscriptions is enabled. Try everything in **Test mode** first; live mode has its own keys and plans.
2. Under Subscriptions > Plans, create a monthly plan of ₹99 and a yearly plan of ₹499. The site shows the prices set there.
3. Under Account & Settings > API keys, generate a key.
4. On the server (Render > the service > Environment), set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_PLAN_MONTHLY`, `RAZORPAY_PLAN_YEARLY`, `CONTACT_EMAIL` and `SUBSCRIPTION_ENABLED=true`.
5. For live payments, Razorpay asks for links to these pages: `/about`, `/contact`, `/pricing`, `/terms`, `/privacy` and `/refunds`. Read them first, because they are your promises to customers.

**Android:** Google Play forbids leading people from the app to another way to pay. The app may say that Premium is on the website and accept a code, but it must not link to the website, and neither may the Play listing. `/privacy` opens from the app, so it must not link there either.

The app keeps its own count of free recipes, and the server keeps one in memory that resets when it restarts. Clearing the app's data therefore gives someone their free recipes again, and a Premium code works on any number of devices. Closing both gaps needs a database.

## API
- `GET /health`
- `POST /api/recipes/generate` `{ ingredients: string[], preferences?: { cuisine, mealType, diet, servings, difficulty, maxMinutes, avoid, avoidTitles } }`
- `POST /api/ingredients/detect` `{ imageBase64, mimeType }`
- `POST /api/reports` `{ reason, recipe }` (logged as `RECIPE_REPORT`)
- `GET /api/subscription` with `x-install-id` and, for subscribers, `x-premium-code` (free recipes used, plans and Premium status)
- `POST /api/subscription/checkout` `{ plan: "monthly" | "yearly" }` (website only) and `POST /api/subscription/cancel` with `x-premium-code`
- `GET /privacy` (privacy policy page)
Send `x-app-token` when the server sets `APP_API_TOKEN`.

## Before a public launch
Real authentication and per-user quotas, a hosted database if you want sync across devices, crash reporting. Set `CONTACT_EMAIL` on the server so the privacy policy at `/privacy` shows it. Nutrition values are AI estimates; users must verify allergens and food safety.
