# Changelog

## 5.3.0: Premium subscription
- 10 free recipes per person, then Premium for ₹99 a month or ₹499 a year, in all 8 languages. People pay on the website by UPI or card (Razorpay) and get a Premium code that also works in the Android app.
- New pages for Razorpay: `/about`, `/contact`, `/pricing`, `/terms` and `/refunds`.
- Off by default. It turns on with `SUBSCRIPTION_ENABLED=true` on the server; see "Premium subscription" in the README.

## 5.2.0 — Google Play release
- "Report this recipe" on every AI recipe, in all 8 languages.
- Privacy policy at `/privacy`, linked from Profile > About.
- Picking a gallery photo no longer asks for photo access; the microphone permission is gone; the app only uses HTTPS.
- The AI ignores non-food ingredients and refuses offensive text.

## 4.1.0 — languages and dish pictures
- App in 8 languages: English, Hindi, Tamil, Malayalam, Telugu, Kannada, Bengali, Marathi. Pick on first launch, from the language button on Home, or in Profile.
- Recipes are written by the AI in the chosen language, and read-aloud uses that language's voice.
- Each recipe shows a picture of the dish (generated free by Pollinations, no key needed; falls back to an icon).
- Server settings removed from Profile (the hosted server is built in). Tap Version 7 times to show them for testing.

## 4.0.0 — modern dark UI
- Chosen by Devqora from three style options: modern dark (charcoal, bright green accent).
- Plus Jakarta Sans font, rounded cards, pill chips, floating tab bar, "Scan your fridge" card, horizontal cuisine and meal chips.
- Recipe: hero card, stat tiles, round action buttons, numbered step cards, colour macro tiles, chef's tips.
- Saved recipes as a 2-column card grid; profile with stats; new focused cooking mode with step progress segments.
- New dark app icon (green steaming bowl).

## 3.0.0 — native-style UI
- Replaced the dark gradient look with a restrained light design: system font, one accent colour, no gradients or decorative icons.
- iOS-style large titles, standard bottom tab bar, grouped list rows and bottom-sheet pickers for Cuisine, Meal, Diet, Difficulty and Time.
- Recipe: plain title and facts strip (time, servings, level, calories), segmented Ingredients / Method / Nutrition, nutrition as a table.
- Saved as a searchable list; Profile as grouped settings. Cooking mode is a clean full-screen reader with Previous / Next.
- New app icon (white steaming bowl on terracotta). "Developed by Devqora and team" kept on Cook and Profile.

## 2.0.0 — redesign
- New UI: warm dark theme with orange gradients, Ionicons, floating tab bar, greeting header with live server status.
- Home: ingredient chips with quick-add suggestions, photo scan tiles, collapsible preferences with segmented controls.
- Recipe: gradient hero with meta pills, action bar, Ingredients / Steps / Nutrition tabs, tickable ingredient checklist with "have" tags, step timeline, macro bar.
- Saved: searchable 2-column grid. Profile: avatar card with stats, shopping list, preferences, server settings.
- Cooking mode: large step number, gradient progress, read-aloud per step. Haptic feedback throughout.
- The web version is now the same app as the APK (Expo web build served by the backend at /).

## 1.2.0
- Groq support (default when GROQ_API_KEY is set): gpt-oss-120b for recipes, Qwen vision for photo scanning, JSON mode + zod validation. OpenAI still works.
- The backend now serves a web version of the app at `/`, so one hosted URL is the demo link and the Android app's backend.
- Content Security Policy tuned for the web app; 13 tests.

## 1.1.0
### Fixed
- `npm install` in backend failed (openai 5.x required zod 3, project used zod 4). Upgraded `openai`.
- AI output was parsed with a bare `JSON.parse`; a markdown fence or partial answer crashed the request. Now uses OpenAI structured outputs (JSON schema), tolerant parsing and zod validation with safe defaults.
- "Take a photo" was advertised but only the gallery picker existed. Added camera capture.
- Installed builds could not reach a backend: the URL was baked in at build time. Added in-app Server settings.
- Release APKs block plain `http://` addresses on Android; enabled cleartext for local testing.
- Saved recipes were matched by title only; now have stable ids. Shopping list and history were lost on restart; now persisted.
- Missing fields in a recipe crashed the screen; recipes are normalised before display.
- Network calls had no timeout; now 90 s with clear messages.
- Android back button closed the app from any tab.

### Added
- Difficulty and max-time filters, "Try another" recipe, recently generated list, cooking mode, share recipe/list, saved search and delete, servings stepper, merge/replace detected ingredients, profile defaults incl. always-avoid list.
- Backend: per-endpoint AI rate limit, optional `APP_API_TOKEN`, trust-proxy for hosting, prompt hardening, 413 for oversized images, graceful shutdown, OpenAI timeout.
- Tests (`npm test`), Dockerfile, `render.yaml`, `eas.json`, custom app icon, iOS bundle id.
