import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ScrollViewInstance, TextInputInstance } from "react-native";
import {
  ActivityIndicator, Alert, BackHandler, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Share,
  StatusBar, StyleSheet, Text, TextInput, View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import * as Speech from "expo-speech";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { translator, LANGS, type LangCode } from "./i18n";
import { C, withFont } from "./theme";
import { useSubscription } from "./useSubscription";
import { manageSubscription, PremiumSheet } from "./Premium";
import { useFonts, PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from "@expo-google-fonts/plus-jakarta-sans";

const HOSTED_API_URL = "https://ai-recipe-generator-ig3r.onrender.com";
// On the web the app is served by the backend itself, so it talks to its own address.
const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL
  || (Platform.OS === "web" && typeof window !== "undefined" && /^https?:/.test(window.location.origin) ? window.location.origin : HOSTED_API_URL);
const REQUEST_TIMEOUT_MS = 90_000;
const VERSION = "5.3.0";
const PRIVACY_URL = `${HOSTED_API_URL}/privacy`;

type AlertButton = { text: string; onPress?: () => void; style?: "default" | "cancel" | "destructive" };
/** Alert.alert does nothing on react-native-web, so fall back to the browser's dialogs there. */
function notify(title: string, message = "", buttons?: AlertButton[]) {
  if (Platform.OS !== "web") { Alert.alert(title, message, buttons); return; }
  const text = message ? `${title}\n\n${message}` : title;
  const actions = (buttons || []).filter(b => b.style !== "cancel");
  if (actions.length <= 1) {
    if (buttons?.some(b => b.style === "cancel")) { if (window.confirm(text)) actions[0]?.onPress?.(); }
    else { window.alert(text); actions[0]?.onPress?.(); }
    return;
  }
  if (window.confirm(`${text}\n\nOK = ${actions[actions.length - 1].text}, Cancel = ${actions[0].text}`)) actions[actions.length - 1].onPress?.();
  else actions[0].onPress?.();
}

type Recipe = {
  id?: string; savedAt?: number;
  title: string; description: string; cuisine: string; mealType: string;
  prepMinutes: number; cookMinutes: number; servings: number; difficulty: string;
  ingredients: { name: string; quantity: string }[]; steps: string[];
  nutrition: { calories: number; proteinGrams: number; carbsGrams: number; fatGrams: number };
  tips: string[]; allergenNotes: string; imagePrompt?: string;
};
type ShopItem = { text: string; done: boolean };
type Tab = "Home" | "Create" | "Saved" | "Profile";
type ApiState = "checking" | "connected" | "missing-key" | "offline";
type IconName = React.ComponentProps<typeof Ionicons>["name"];
type Picker = { title: string; options: string[]; value: string; onPick: (v: string) => void; label?: (v: string) => string } | null;
/** Current translator; set on every render of App so child components use the chosen language. */
let L = translator("en");

/** Real food photos (CC BY 2.0, from Flickr via Google's Open Images); authors are credited in Profile > About. */
const PHOTO = {
  hero: require("./assets/photos/hero.jpg"),
  any: require("./assets/photos/any.jpg"),
  indian: require("./assets/photos/indian.jpg"),
  southindian: require("./assets/photos/southindian.jpg"),
  italian: require("./assets/photos/italian.jpg"),
  chinese: require("./assets/photos/chinese.jpg"),
  mexican: require("./assets/photos/mexican.jpg"),
  thai: require("./assets/photos/thai.jpg"),
  med: require("./assets/photos/med.jpg"),
  cake: require("./assets/photos/cake.jpg"),
  pancakes: require("./assets/photos/pancakes.jpg"),
  shrimp: require("./assets/photos/shrimp.jpg"),
  egg: require("./assets/photos/egg.jpg"),
  burger: require("./assets/photos/burger.jpg"),
  salad: require("./assets/photos/salad.jpg"),
  noodles: require("./assets/photos/noodles.jpg"),
  rice: require("./assets/photos/rice.jpg"),
  pan: require("./assets/photos/pan.jpg"),
  veg: require("./assets/photos/veg.jpg"),
  curry: require("./assets/photos/curry.jpg"),
};
type Photo = keyof typeof PHOTO;
const CUISINE_PHOTO: Record<string, Photo> = {
  Any: "any", Indian: "indian", "South Indian": "southindian", Italian: "italian", Chinese: "chinese", Mexican: "mexican", Thai: "thai", Mediterranean: "med",
};
const PHOTO_CREDITS = "Food photos (CC BY 2.0, via Open Images): Juliano Mendes, Peter Sejersen, taylorandayumi, Debbie Tingzon, John (jrs4), Reynosa Blogs, Hungry Dudes, Moe Moosa, Alex Dugger, Parker Knight, rovingI, David Berkowitz, gaku., mosespreciado, Adriel Hampton, pirillur aki turi, Listener42, Le living and co, Vee Satayamas and others on Flickr.";

const KEYS = {
  saved: "ai-recipe-generator-saved-v1",
  prefs: "ai-recipe-generator-prefs-v1",
  shopping: "ai-recipe-generator-shopping-v1",
  history: "ai-recipe-generator-history-v1",
  server: "ai-recipe-generator-server-v1",
  lang: "ai-recipe-generator-lang-v1",
  onboarded: "ai-recipe-generator-onboarded-v1",
};
const CUISINES = ["Any", "Indian", "South Indian", "Italian", "Chinese", "Mexican", "Thai", "Mediterranean"];
const MEALS = ["Breakfast", "Lunch", "Dinner", "Snack", "Dessert"];
const DIETS = ["No restriction", "Vegetarian", "Vegan", "Eggetarian", "High protein", "Gluten-free", "Low carb"];
const LEVELS = ["Any", "Easy", "Medium", "Hard"];
const TIMES = ["Any", "15", "30", "45", "60"];

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const totalMinutes = (r: Recipe) => (Number(r.prepMinutes) || 0) + (Number(r.cookMinutes) || 0);
const cleanUrl = (u: string) => u.trim().replace(/\/+$/, "");
const tap = () => { if (Platform.OS !== "web") Haptics.selectionAsync().catch(() => {}); };
const splitList = (v: string) => v.split(/[,\n]/).map(x => x.trim().toLowerCase()).filter(Boolean);
const timeLabel = (v: string) => v === "Any" ? L.t("noLimit") : L.t("upTo", { n: v });
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Fills in anything the server left out so the UI never crashes on a partial recipe. */
function normalize(r: Partial<Recipe>): Recipe {
  return {
    id: r.id || newId(), savedAt: r.savedAt,
    title: r.title || "Untitled recipe", description: r.description || "",
    cuisine: r.cuisine || "Any", mealType: r.mealType || "",
    prepMinutes: Number(r.prepMinutes) || 0, cookMinutes: Number(r.cookMinutes) || 0,
    servings: Number(r.servings) || 2, difficulty: r.difficulty || "Medium",
    ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
    steps: Array.isArray(r.steps) ? r.steps : [],
    nutrition: { calories: 0, proteinGrams: 0, carbsGrams: 0, fatGrams: 0, ...(r.nutrition || {}) },
    tips: Array.isArray(r.tips) ? r.tips : [], allergenNotes: r.allergenNotes || "", imagePrompt: r.imagePrompt || "",
  };
}

/** A generated picture of the dish (free, no key; each phone fetches its own). Same recipe gives the same picture. */
function dishImageUrl(r: Recipe) {
  const prompt = `${r.imagePrompt || r.title}, appetizing home-cooked dish, food photography, served on a plate, natural light`;
  let h = 7; for (const ch of r.title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 300))}?width=960&height=600&seed=${h % 100000}`;
}

function recipeAsText(r: Recipe) {
  return [
    r.title, r.description, "",
    `Prep ${r.prepMinutes} min · Cook ${r.cookMinutes} min · Serves ${r.servings}`, "",
    "INGREDIENTS", ...r.ingredients.map(i => `• ${i.quantity} ${i.name}`.trim()), "",
    "STEPS", ...r.steps.map((s, i) => `${i + 1}. ${s}`), "",
    r.tips.length ? "TIPS\n" + r.tips.map(t => `• ${t}`).join("\n") : "",
    "", "Made with AI Recipe Generator by Devqora. Nutrition is an estimate; check allergens.",
  ].join("\n");
}

export default function App() {
  const [tab, setTab] = useState<Tab>("Home");
  const [api, setApi] = useState<ApiState>("checking");
  const [serverUrl, setServerUrl] = useState(DEFAULT_API_URL);
  const [serverDraft, setServerDraft] = useState(DEFAULT_API_URL);
  const [appToken, setAppToken] = useState("");
  const [items, setItems] = useState<string[]>(["tomato", "onion", "rice"]);
  const [draft, setDraft] = useState("");
  const [cuisine, setCuisine] = useState("Any");
  const [diet, setDiet] = useState("No restriction");
  const [meal, setMeal] = useState("Dinner");
  const [level, setLevel] = useState("Any");
  const [maxTime, setMaxTime] = useState("Any");
  const [servings, setServings] = useState(2);
  const [avoid, setAvoid] = useState("");
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [saved, setSaved] = useState<Recipe[]>([]);
  const [history, setHistory] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [profileName, setProfileName] = useState("Home Cook");
  const [shopping, setShopping] = useState<ShopItem[]>([]);
  const [search, setSearch] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [cookStep, setCookStep] = useState<number | null>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [lang, setLang] = useState<LangCode>("en");
  const [showServer, setShowServer] = useState(false);
  const [versionTaps, setVersionTaps] = useState(0);
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const [needLang, setNeedLang] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showPremium, setShowPremium] = useState(false);
  const sub = useSubscription(serverUrl);
  const inputRef = useRef<TextInputInstance>(null);
  const tr = useMemo(() => translator(lang), [lang]);
  L = tr; s = lang === "en" ? sFont : sSystem;
  const { t, opt } = tr;
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [fontsLoaded] = useFonts({ PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });

  useEffect(() => { loadData(); }, []);
  useEffect(() => { checkApi(serverUrl); }, [serverUrl]);
  useEffect(() => { scrollRef.current?.scrollTo({ y: 0, animated: false }); }, [tab]);
  useEffect(() => {
    // Android back button: close sheet, leave cooking mode, then go Home before closing the app.
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (picker) { setPicker(null); return true; }
      if (cookStep !== null) { setCookStep(null); return true; }
      if (tab !== "Home") { setTab("Home"); return true; }
      return false;
    });
    return () => sub.remove();
  }, [tab, cookStep, picker]);
  useEffect(() => () => { Speech.stop(); }, []);

  async function api_fetch(path: string, body?: unknown) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const r = await fetch(`${serverUrl}${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", ...(appToken ? { "x-app-token": appToken } : {}), ...await sub.headers() },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(data.error || `Server error (${r.status})`), { code: data.code });
      return data;
    } catch (e: any) {
      if (e?.name === "AbortError") throw new Error(L.t("tooLong"));
      if (e instanceof TypeError) throw new Error(L.t("cantReach"));
      throw e;
    } finally { clearTimeout(timer); }
  }

  async function checkApi(url: string) {
    setApi("checking");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60_000);
    try {
      const r = await fetch(`${url}/health`, { signal: ctrl.signal });
      const j = await r.json();
      setApi(r.ok ? (j.aiConfigured ? "connected" : "missing-key") : "offline");
    } catch { setApi("offline"); } finally { clearTimeout(timer); }
  }

  async function loadData() {
    try {
      const [s, p, sh, h, sv, lg, ob] = await Promise.all([KEYS.saved, KEYS.prefs, KEYS.shopping, KEYS.history, KEYS.server, KEYS.lang, KEYS.onboarded].map(k => AsyncStorage.getItem(k)));
      // People updating from an older version have already picked a language, so they skip the welcome screen.
      const seen = !!ob || !!lg;
      setOnboarded(seen);
      if (lg && LANGS.some(l => l.code === lg)) setLang(lg as LangCode);
      else if (seen) askLanguage("en"); else setNeedLang(true);
      if (s) setSaved(JSON.parse(s).map(normalize));
      if (h) setHistory(JSON.parse(h).map(normalize));
      if (sh) {
        const list = JSON.parse(sh);
        setShopping(list.map((x: any) => typeof x === "string" ? { text: x, done: false } : x));
      }
      if (p) {
        const v = JSON.parse(p);
        setProfileName(v.name || "Home Cook"); setDiet(v.diet || "No restriction");
        if (v.avoid) setAvoid(v.avoid);
        if (v.cuisine) setCuisine(v.cuisine);
        if (v.servings) setServings(v.servings);
      }
      if (sv) {
        const v = JSON.parse(sv);
        const url = v.url && !/10\.0\.2\.2/.test(v.url) ? v.url : DEFAULT_API_URL;
        setServerUrl(url); setServerDraft(url);
        if (v.token) setAppToken(v.token);
      }
    } catch { /* first launch or corrupt storage: keep defaults */ setOnboarded(o => o ?? false); }
  }
  function finishOnboarding() {
    tap(); setOnboarded(true); AsyncStorage.setItem(KEYS.onboarded, "1").catch(() => {});
    if (needLang) { setNeedLang(false); askLanguage(lang); }
  }

  const store = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => {});
  function persistSaved(next: Recipe[]) { setSaved(next); store(KEYS.saved, next); }
  function persistShopping(next: ShopItem[]) { setShopping(next); store(KEYS.shopping, next); }

  function addItems(text: string) {
    const fresh = splitList(text).filter(x => !items.includes(x));
    if (fresh.length) { setItems([...items, ...fresh].slice(0, 30)); tap(); }
    setDraft("");
  }
  const removeItem = (x: string) => setItems(items.filter(i => i !== x));

  function chooseLang(code: string) {
    const next = (LANGS.find(l => l.code === code)?.code || "en") as LangCode;
    setLang(next); AsyncStorage.setItem(KEYS.lang, next).catch(() => {});
    // Swap the starter ingredients into the new language if the user hasn't changed them yet.
    const starters = LANGS.map(l => translator(l.code).suggestions.slice(1, 4).join("|"));
    if (starters.includes(items.join("|")) || items.join("|") === "tomato|onion|rice") setItems(translator(next).suggestions.slice(1, 4).map(x => x.toLowerCase()));
    Speech.stop(); setSpeaking(false);
  }
  function askLanguage(current: string) {
    setPicker({ title: "Language / भाषा", options: LANGS.map(l => l.code), value: current, onPick: chooseLang,
      label: c => { const l = LANGS.find(x => x.code === c)!; return l.code === "en" ? l.native : `${l.native}  ·  ${l.english}`; } });
  }

  async function generate(different = false) {
    const list = [...items, ...splitList(draft)];
    if (draft.trim()) addItems(draft);
    if (!list.length) { notify(t("addIngTitle"), t("addIngText")); return; }
    tap();
    if (sub.blocked) { setShowPremium(true); return; }
    setLoading(true); Speech.stop(); setSpeaking(false);
    if (!different) { setRecipe(null); setTab("Create"); }
    try {
      const data = await api_fetch("/api/recipes/generate", {
        ingredients: [...new Set(list)].slice(0, 30),
        preferences: {
          cuisine, mealType: meal, diet, servings, difficulty: level, avoid,
          ...(maxTime !== "Any" ? { maxMinutes: Number(maxTime) } : {}),
          ...(different && recipe ? { avoidTitles: [recipe.title, ...history.slice(0, 4).map(h => h.title)] } : {}),
        },
        language: tr.info.ai,
      });
      const r = normalize(data.recipe);
      setRecipe(r); setTab("Create"); sub.countRecipe();
      const nextHistory = [r, ...history.filter(h => h.title !== r.title)].slice(0, 15);
      setHistory(nextHistory); store(KEYS.history, nextHistory);
    } catch (e: any) {
      if (!different) setTab("Home");
      if (e.code === "free_limit") { await sub.reachedLimit(); setShowPremium(true); }
      else notify(t("genFail"), e.message || t("tryAgain"));
    } finally { setLoading(false); }
  }

  async function detectIngredients(source: "camera" | "library") {
    // The gallery uses the system photo picker, which hands over only the chosen photo and needs no permission.
    if (source === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      notify(t("permTitle"), t("permCamera"));
      return;
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], base64: true, quality: 0.5, allowsEditing: false };
    const result = source === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (result.canceled || !result.assets[0]?.base64) return;
    setDetecting(true);
    try {
      const asset = result.assets[0];
      const mime = asset.mimeType === "image/png" ? "image/png" : asset.mimeType === "image/webp" ? "image/webp" : "image/jpeg";
      const data = await api_fetch("/api/ingredients/detect", { imageBase64: asset.base64, mimeType: mime });
      const found: string[] = (data.ingredients || []).map((x: string) => String(x).toLowerCase());
      if (!found.length) { notify(t("noneFound"), t("noneFoundText")); return; }
      const unsure = (data.uncertainItems || []).length ? `\n\n${t("notSure", { x: data.uncertainItems.join(", ") })}` : "";
      notify(t("found"), `${found.join(", ")}${unsure}`, [
        { text: t("replaceList"), onPress: () => setItems(found.slice(0, 30)) },
        { text: t("addToList"), onPress: () => setItems([...new Set([...items, ...found])].slice(0, 30)), style: "default" },
      ]);
    } catch (e: any) { notify(t("photoFail"), e.message); } finally { setDetecting(false); }
  }

  const isSaved = !!recipe && saved.some(x => x.id === recipe.id || x.title === recipe.title);
  function toggleSave() {
    if (!recipe) return;
    tap();
    persistSaved(isSaved ? saved.filter(x => x.id !== recipe.id && x.title !== recipe.title) : [{ ...recipe, savedAt: Date.now() }, ...saved]);
  }
  function deleteSaved(r: Recipe) {
    notify(t("removeSavedQ"), r.title, [
      { text: t("cancel"), style: "cancel" },
      { text: t("remove"), style: "destructive", onPress: () => persistSaved(saved.filter(x => x.id !== r.id)) },
    ]);
  }
  function addToShopping(item: Recipe) {
    const have = new Set(items);
    const fresh = item.ingredients
      .filter(x => !have.has(x.name.trim().toLowerCase()))
      .map(x => `${x.quantity} ${x.name}`.trim())
      .filter(text => !shopping.some(s => s.text.toLowerCase() === text.toLowerCase()));
    persistShopping([...shopping, ...fresh.map(text => ({ text, done: false }))]);
    tap();
    notify(t("shoppingList"), fresh.length
      ? t("addedItems", { n: fresh.length })
      : t("nothingAdded"));
  }
  /** Google Play requires a way to report AI content without leaving the app. */
  function reportRecipe(item: Recipe) {
    const labels: Record<string, string> = { offensive: t("reportOffensive"), unsafe: t("reportUnsafe"), incorrect: t("reportIncorrect"), other: t("reportOther") };
    setPicker({ title: t("reportTitle"), options: Object.keys(labels), value: "", label: v => labels[v], onPick: async reason => {
      try {
        await api_fetch("/api/reports", { reason, language: tr.info.ai, recipe: { title: item.title, description: item.description, ingredients: item.ingredients.map(x => x.name), steps: item.steps, imagePrompt: item.imagePrompt || "" } });
        notify(t("reportThanks"), t("reportThanksText"));
      } catch (e: any) { notify(t("reportFail"), e.message || t("tryAgain")); }
    } });
  }
  async function shareText(title: string, message: string) {
    try { await Share.share({ title, message }); } catch { /* cancelled */ }
  }
  function speak(text: string) {
    Speech.stop();
    setSpeaking(true);
    Speech.speak(text, { language: tr.info.speech, rate: 0.95, onDone: () => setSpeaking(false), onStopped: () => setSpeaking(false), onError: () => setSpeaking(false) });
  }
  const stopSpeaking = () => { Speech.stop(); setSpeaking(false); };

  function saveProfile() {
    store(KEYS.prefs, { name: profileName, diet, avoid, cuisine, servings });
    tap();
    notify(t("prefsSaved"), t("prefsSavedText"));
  }
  function saveServer() {
    const url = cleanUrl(serverDraft);
    if (!/^https?:\/\/.+/i.test(url)) { notify("Invalid address", "Use a full address such as https://your-api.onrender.com"); return; }
    setServerUrl(url); store(KEYS.server, { url, token: appToken });
    checkApi(url);
  }

  const filteredSaved = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? saved.filter(r => `${r.title} ${r.cuisine} ${r.ingredients.map(i => i.name).join(" ")}`.toLowerCase().includes(q)) : saved;
  }, [saved, search]);
  const statusText = { connected: "Connected", "missing-key": "Server has no AI key", checking: "Connecting…", offline: "Can't reach server" }[api];
  const statusColor = api === "connected" ? C.ok : api === "checking" ? C.faint : C.brand;
  const suggestions = tr.suggestions.filter(x => !items.includes(x.toLowerCase())).slice(0, 6);
  const open = (title: string, options: string[], value: string, onPick: (v: string) => void, label: (v: string) => string = opt) => setPicker({ title, options, value, onPick, label });

  if (!fontsLoaded || onboarded === null) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  /* ---------- welcome screen (first launch) ---------- */
  if (!onboarded) {
    return <View style={s.onRoot}>
      <StatusBar barStyle="light-content" />
            <Image source={PHOTO.hero} style={s.onPhoto} resizeMode="cover" />
      <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0.35)", "rgba(0,0,0,0)", "rgba(0,0,0,0.55)", "#000"]} locations={[0, 0.2, 0.5, 0.66]} style={StyleSheet.absoluteFill} />
      <View style={{ flex: 1 }} />
      <View style={s.onBottom}>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
          <Text style={s.onTitle}>{t("onTitle")}</Text>
          <View style={s.onTile}><Image source={PHOTO.southindian} style={s.onTileImg} /></View>
        </View>
        <Text style={s.onText}>{t("onText")}</Text>
        <Pressable onPress={finishOnboarding} style={({ pressed }) => [s.onBtn, pressed && { opacity: 0.85 }]} accessibilityRole="button">
          <View style={s.onBtnIcon}><Ionicons name="restaurant" size={20} color="#fff" /></View>
          <Text style={s.onBtnText}>{t("getStarted")}</Text>
          <Text style={s.onBtnArrows}>›››</Text>
        </Pressable>
      </View>
    </View>;
  }

  /* ---------- cooking mode ---------- */
  if (recipe && cookStep !== null) {
    const step = recipe.steps[cookStep];
    const last = cookStep === recipe.steps.length - 1;
    return <View style={s.cookRoot}>
      <StatusBar barStyle="light-content" />
      <View style={s.cookBar}>
        <IconBtn icon="close" label="Close cooking mode" onPress={() => { stopSpeaking(); setCookStep(null); }} />
        <Text style={s.cookCounter}>{t("stepOf", { n: cookStep + 1, total: recipe.steps.length })}</Text>
        <IconBtn icon={speaking ? "stop" : "volume-high-outline"} label="Read step aloud" onPress={() => speaking ? stopSpeaking() : speak(step)} />
      </View>
      <View style={s.cookBars}>
        {recipe.steps.map((_, i) => <View key={i} style={[s.cookBarSeg, i <= cookStep && { backgroundColor: C.brand }]} />)}
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 24, paddingTop: 36 }}>
        <Text style={s.cookNum}>{String(cookStep + 1).padStart(2, "0")}</Text>
        <Text style={s.cookStep}>{step}</Text>
        <Text style={s.cookRecipe}>{recipe.title}</Text>
      </ScrollView>
      <View style={s.cookFooter}>
        <Pressable onPress={() => { stopSpeaking(); setCookStep(cookStep - 1); }} disabled={cookStep === 0}
          style={[s.cookBack, cookStep === 0 && { opacity: 0.35 }]} accessibilityLabel="Previous step">
          <Ionicons name="arrow-back" size={22} color={C.text} />
        </Pressable>
        <Button style={{ flex: 1 }} icon={last ? "checkmark" : "arrow-forward"} label={last ? t("finish") : t("nextStep")}
          onPress={() => { stopSpeaking(); tap(); last ? setCookStep(null) : setCookStep(cookStep + 1); }} />
      </View>
    </View>;
  }

  const firstName = profileName.trim() && profileName.trim() !== "Home Cook" ? profileName.trim().split(/\s+/)[0] : "";
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t("greetMorning") : hour < 17 ? t("greetAfternoon") : t("greetEvening");
  const titles: Record<Tab, string> = { Home: "", Create: t("tabRecipe"), Saved: t("titleSaved"), Profile: t("tabProfile") };

  return <View style={s.root}>
    <StatusBar barStyle="light-content" />
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView ref={scrollRef} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <LinearGradient pointerEvents="none" colors={["#4A2DB0", "rgba(40,22,100,0.55)", "rgba(8,8,12,0)"]} locations={[0, 0.45, 1]} style={s.topGlow} />

        {tab === "Home"
          ? <>
            <View style={s.homeHead}>
              <Pressable onPress={() => setTab("Profile")} style={s.headAvatar} accessibilityLabel="Profile">
                <Text style={s.headAvatarText}>{(profileName.trim()[0] || "C").toUpperCase()}</Text>
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={s.hello}>{firstName ? t("hello") : greeting}</Text>
                <Text style={s.helloName} numberOfLines={1}>{firstName || profileName.trim() || "Home Cook"}</Text>
              </View>
              <Pressable onPress={() => askLanguage(lang)} style={s.langBtn} accessibilityLabel="Language">
                <Ionicons name="language" size={18} color={C.text} />
                <View style={s.langBadge}><Text style={s.langBadgeText}>{tr.info.code.toUpperCase()}</Text></View>
              </Pressable>
            </View>
            <Text style={s.homeTitle}>{t("homeTitle")}</Text>
          </>
          : <View style={s.titleRow}>
              <Text style={s.pageTitle}>{titles[tab]}</Text>
              {tab === "Create" && recipe && <View style={s.headerActions}>
                <IconBtn icon="share-social-outline" label="Share" onPress={() => shareText(recipe.title, recipeAsText(recipe))} />
                <IconBtn icon={isSaved ? "heart" : "heart-outline"} color={isSaved ? C.rose : C.text} label={isSaved ? "Remove from saved" : "Save"} onPress={toggleSave} />
              </View>}
            </View>}

        {api !== "connected" && api !== "checking" && <Pressable style={s.notice} onPress={() => checkApi(serverUrl)}>
          <View style={s.noticeIcon}><Ionicons name="cloud-offline-outline" size={18} color={C.warnText} /></View>
          <Text style={s.noticeText}>{api === "offline" ? t("offline") : t("missingKey")}</Text>
          <Ionicons name="chevron-forward" size={16} color={C.warnText} />
        </Pressable>}

        {tab === "Home" && <>
          <View style={s.searchRow}>
            <View style={s.searchPill}>
              <Ionicons name="search" size={19} color={C.sub} />
              <TextInput ref={inputRef} style={s.searchInput} value={draft} onChangeText={setDraft} onSubmitEditing={() => addItems(draft)}
                placeholder={t("addPlaceholder")} placeholderTextColor={C.faint} returnKeyType="done" blurOnSubmit={false} />
              {!!draft.trim() && <Pressable onPress={() => addItems(draft)} style={s.addBtn} accessibilityLabel="Add ingredient">
                <Ionicons name="add" size={20} color="#fff" />
              </Pressable>}
            </View>
            <Pressable onPress={() => { setShowFilters(!showFilters); tap(); }} style={[s.filterBtn, showFilters && { backgroundColor: "#fff" }]} accessibilityLabel={t("filters")}>
              <Ionicons name="options-outline" size={22} color={showFilters ? C.brand : "#fff"} />
            </Pressable>
          </View>

          {showFilters && <Card style={{ marginTop: 14 }}>
            <Row icon="leaf-outline" tint="green" label={t("diet")} value={opt(diet)} onPress={() => open(t("diet"), DIETS, diet, setDiet)} chevron />
            <Row icon="speedometer-outline" tint="purple" label={t("difficulty")} value={opt(level)} onPress={() => open(t("difficulty"), LEVELS, level, setLevel)} chevron />
            <Row icon="time-outline" tint="blue" label={t("time")} value={timeLabel(maxTime)} onPress={() => open(t("time"), TIMES, maxTime, setMaxTime, timeLabel)} chevron />
            <Row icon="people-outline" tint="orange" label={t("servings")} right={<Stepper value={servings} onChange={setServings} />} />
            <View style={[s.rowInput, s.rowLast]}>
              <TintIcon icon="ban-outline" tint="rose" />
              <Text style={s.fieldLabel} numberOfLines={1}>{t("avoid")}</Text>
              <TextInput style={s.rowField} value={avoid} onChangeText={setAvoid} placeholder={t("avoidPh")} placeholderTextColor={C.faint} />
            </View>
          </Card>}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[s.hScroll, { marginTop: 22 }]} contentContainerStyle={{ gap: 14, paddingHorizontal: 20 }}>
            {CUISINES.map(c => {
              const on = c === cuisine;
              return <Pressable key={c} onPress={() => { setCuisine(c); tap(); }} style={s.cat} accessibilityState={{ selected: on }} accessibilityLabel={opt(c)}>
                <View style={[s.catCircle, on && s.catCircleOn]}>
                  <Image source={PHOTO[CUISINE_PHOTO[c] || "any"]} style={s.catImg} />
                </View>
                <Text style={[s.catText, on && { color: C.text, fontWeight: "700" }]} numberOfLines={1}>{opt(c)}</Text>
              </Pressable>;
            })}
          </ScrollView>

          <LinearGradient colors={["#C9B6FF", "#E8DDF6", "#F7E27E", "#F4D63E"]} locations={[0, 0.38, 0.82, 1]} style={s.aiCard}>
            <View style={s.aiHead}>
              <View style={s.aiIcon}><Ionicons name="sparkles" size={22} color={C.brand} /></View>
              <Text style={s.aiTitle}>{t("aiCardTitle")}</Text>
            </View>
            <View style={s.aiBox}>
              {items.map(x => <Pressable key={x} onPress={() => removeItem(x)} style={s.aiChip} accessibilityLabel={`Remove ${x}`}>
                <Text style={s.aiChipText}>{cap(x)}</Text><Ionicons name="close" size={15} color={C.ink} />
              </Pressable>)}
              <Pressable onPress={() => inputRef.current?.focus()} style={s.aiChip}>
                <Ionicons name="add" size={16} color={C.ink} /><Text style={s.aiChipText}>{t("addIngredients")}</Text>
              </Pressable>
            </View>
            {suggestions.length > 0 && <View style={s.aiSugg}>
              <Text style={s.aiSuggLabel}>{t("quickAdd")}</Text>
              {suggestions.slice(0, 4).map(x => <Pressable key={x} onPress={() => addItems(x)} style={s.aiSuggChip}>
                <Text style={s.aiSuggText}>+ {cap(x)}</Text>
              </Pressable>)}
            </View>}
            <Pressable onPress={() => generate(false)} disabled={loading || !items.length}
              style={({ pressed }) => [s.genBtn, (pressed || loading) && { opacity: 0.85 }, !items.length && { opacity: 0.5 }]}>
              {loading ? <ActivityIndicator color="#fff" /> : <Ionicons name="sparkles" size={18} color="#fff" />}
              <Text style={s.genText}>{loading ? t("finding") : t("generate")}</Text>
            </Pressable>
            {sub.enabled && !sub.premium && <Pressable onPress={() => setShowPremium(true)} hitSlop={8} accessibilityRole="button">
              <Text style={s.freeLeft}>{sub.left ? t("premiumLeft", { n: sub.left }) : t("premiumNoneLeft", { n: sub.freeLimit })}</Text>
            </Pressable>}
          </LinearGradient>

          <SectionHead title={t("meal")} />
          <ChipRow options={MEALS} value={meal} onChange={setMeal} />

          <View style={s.scanCard}>
            <Image source={PHOTO.veg} style={s.heroImg} resizeMode="cover" />
            <LinearGradient pointerEvents="none" colors={["rgba(8,8,12,0.92)", "rgba(8,8,12,0.7)", "rgba(8,8,12,0.1)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
            <View style={{ width: "68%" }}>
              <Text style={s.scanTitle}>{t("scanTitle")}</Text>
              <Text style={s.scanKicker}>{t("scanText")}</Text>
              <View style={s.scanBtns}>
                <Pressable onPress={() => detectIngredients("camera")} disabled={detecting} style={s.scanBtn}>
                  {detecting ? <ActivityIndicator size="small" color={C.ink} /> : <Ionicons name="camera" size={15} color={C.ink} />}<Text style={s.scanBtnText}>{detecting ? t("reading") : t("camera")}</Text>
                </Pressable>
                <Pressable onPress={() => detectIngredients("library")} disabled={detecting} style={[s.scanBtn, s.scanBtnGhost]}>
                  <Ionicons name="images-outline" size={15} color="#fff" /><Text style={[s.scanBtnText, { color: "#fff" }]}>{t("gallery")}</Text>
                </Pressable>
              </View>
            </View>
          </View>

          {history.length > 0 && <>
            <SectionHead title={t("recent")} />
            {history.slice(0, 5).map(r => <HistoryRow key={r.id} r={r} onPress={() => { setRecipe(r); setTab("Create"); }} />)}
          </>}
          <Credit />
        </>}

        {tab === "Create" && <>{loading && !recipe
          ? <View style={s.loadingBox}><Image source={PHOTO.pan} style={s.loadingArt} /><ActivityIndicator size="large" color={C.brand} /><Text style={s.loadingText}>{t("loadingText")}</Text></View>
          : recipe
            ? <RecipeView recipe={recipe} loading={loading} speaking={speaking} have={items}
                onReport={() => reportRecipe(recipe)} onShop={() => addToShopping(recipe)} onAnother={() => generate(true)} onCook={() => { tap(); setCookStep(0); }}
                onSpeak={() => speaking ? stopSpeaking() : speak(recipe.steps.map((x, i) => `Step ${i + 1}. ${x}`).join(" "))} />
            : <Empty icon="restaurant-outline" title={t("noRecipeTitle")} text={t("noRecipeText")}
                action={t("addIngredients")} onAction={() => setTab("Home")} />}
        </>}

        {tab === "Saved" && <>
          {saved.length > 0 && <View style={[s.searchPill, { marginTop: 4 }]}>
            <Ionicons name="search" size={20} color={C.sub} />
            <TextInput style={s.searchInput} value={search} onChangeText={setSearch} placeholder={t("searchSaved")} placeholderTextColor={C.faint} />
          </View>}
          {saved.length === 0
            ? <Empty icon="heart-outline" title={t("noSavedTitle")} text={t("noSavedText")} />
            : filteredSaved.length === 0 ? <Text style={s.muted}>{t("noResults", { q: search })}</Text>
            : <View style={s.grid}>{filteredSaved.map(r => <RecipeCard key={r.id} r={r} onPress={() => { setRecipe(r); setTab("Create"); }} onHeart={() => deleteSaved(r)} />)}</View>}
          {saved.length > 0 && <Text style={s.footnote}>{t("holdToRemove")}</Text>}
        </>}

        {tab === "Profile" && <>
          <Card style={{ padding: 20 }}>
            <View style={s.profileRow}>
              <View style={s.avatar}><Text style={s.avatarText}>{(profileName.trim()[0] || "C").toUpperCase()}</Text></View>
              <View style={{ flex: 1 }}>
                <TextInput style={s.profileName} value={profileName} onChangeText={setProfileName} placeholder={t("yourName")} placeholderTextColor={C.faint} />
                <Text style={s.muted}>{t("tapName")}</Text>
              </View>
            </View>
            <View style={s.statsRow}>
              {([[saved.length, t("statSaved")], [history.length, t("statCooked")], [shopping.filter(x => !x.done).length, t("statToBuy")]] as [number, string][]).map(([v, k], i) =>
                <View key={k} style={[s.stat, i > 0 && s.statDivider]}><Text style={s.statValue}>{v}</Text><Text style={s.statLabel}>{k}</Text></View>)}
            </View>
          </Card>

          <SectionHead title={t("shoppingList")} count={shopping.length || undefined}
            action={shopping.length ? t("share") : undefined} onAction={() => shareText(t("shoppingList"), shopping.filter(x => !x.done).map(x => `• ${x.text}`).join("\n"))} />
          <Card>
            {shopping.length === 0
              ? <View style={s.rowPad}><Text style={s.muted}>{t("shoppingEmpty")}</Text></View>
              : shopping.map((item, i) => <Pressable key={`${item.text}-${i}`} style={[s.row, i === shopping.length - 1 && s.rowLast]}
                  onPress={() => persistShopping(shopping.map((x, j) => j === i ? { ...x, done: !x.done } : x))}>
                  <Check on={item.done} />
                  <Text style={[s.rowLabel, { flex: 1 }, item.done && s.done]}>{item.text}</Text>
                </Pressable>)}
          </Card>
          {shopping.length > 0 && <View style={s.inlineActions}>
            <Pill label={t("removeChecked")} icon="checkmark-done" onPress={() => persistShopping(shopping.filter(x => !x.done))} />
            <Pill label={t("clear")} icon="trash-outline" onPress={() => notify(t("clearListQ"), "", [{ text: t("cancel"), style: "cancel" }, { text: t("clear"), style: "destructive", onPress: () => persistShopping([]) }])} />
          </View>}

          {sub.enabled && <>
            <SectionHead title="Premium" />
            <Card>
              <Row icon="star-outline" tint="yellow" label="Premium" value={sub.premium ? t("premiumActive") : t("premiumLeft", { n: sub.left })} chevron last
                onPress={() => sub.premium ? manageSubscription(sub.productId) : setShowPremium(true)} />
            </Card>
            {sub.premium && sub.expiresAt && <Text style={s.footnote}>{t(sub.willRenew ? "renewsOn" : "endsOn", {
              d: new Date(sub.expiresAt).toLocaleDateString(tr.info.speech, { day: "numeric", month: "long", year: "numeric" }) })}</Text>}
          </>}

          <SectionHead title={t("language")} />
          <Card>
            <Row icon="language-outline" tint="blue" label={t("language")} value={tr.info.native} onPress={() => askLanguage(lang)} chevron last />
          </Card>
          <Text style={s.footnote}>{t("languageNote")}</Text>

          <SectionHead title={t("cookingPrefs")} />
          <Card>
            <Row icon="leaf-outline" tint="green" label={t("diet")} value={opt(diet)} onPress={() => open(t("diet"), DIETS, diet, setDiet)} chevron />
            <Row icon="globe-outline" tint="blue" label={t("cuisine")} value={opt(cuisine)} onPress={() => open(t("cuisine"), CUISINES, cuisine, setCuisine)} chevron />
            <Row icon="people-outline" tint="orange" label={t("servings")} right={<Stepper value={servings} onChange={setServings} />} />
            <View style={[s.rowInput, s.rowLast]}>
              <TintIcon icon="ban-outline" tint="rose" />
              <Text style={s.fieldLabel} numberOfLines={1}>{t("avoid")}</Text>
              <TextInput style={s.rowField} value={avoid} onChangeText={setAvoid} placeholder={t("avoidPh")} placeholderTextColor={C.faint} />
            </View>
          </Card>
          <Button style={{ marginTop: 14 }} kind="secondary" label={t("savePrefs")} onPress={saveProfile} />

          {showServer && <>
          <SectionHead title="Server" />
          <Card>
            <Row icon="pulse-outline" tint="green" label="Status" right={<View style={s.statusPill}><View style={[s.dot, { backgroundColor: statusColor }]} /><Text style={s.statusText} numberOfLines={1}>{statusText}</Text></View>} />
            <View style={s.rowInput}>
              <TintIcon icon="link-outline" tint="blue" />
              <Text style={s.fieldLabel} numberOfLines={1}>Address</Text>
              <TextInput style={s.rowField} value={serverDraft} onChangeText={setServerDraft} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholderTextColor={C.faint} />
            </View>
            <View style={[s.rowInput, s.rowLast]}>
              <TintIcon icon="key-outline" tint="purple" />
              <Text style={s.fieldLabel} numberOfLines={1}>App token</Text>
              <TextInput style={s.rowField} value={appToken} onChangeText={setAppToken} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="Optional" placeholderTextColor={C.faint} />
            </View>
          </Card>
          <View style={s.inlineActions}>
            <Pill label="Save and test" icon="refresh" strong onPress={saveServer} />
            <Pill label="Reset" icon="arrow-undo-outline" onPress={() => setServerDraft(DEFAULT_API_URL)} />
          </View>
          <Text style={s.footnote}>The hosted server can take up to a minute to wake up after a quiet period.</Text>
          </>}

          <SectionHead title={t("about")} />
          <Card>
            <Row icon="information-circle-outline" tint="blue" label={t("version")} value={VERSION} onPress={() => { const n = versionTaps + 1; setVersionTaps(n); if (n >= 7) setShowServer(true); }} />
            <Row icon="shield-checkmark-outline" tint="green" label={t("privacyPolicy")} onPress={() => { Linking.openURL(PRIVACY_URL).catch(() => notify(t("privacyPolicy"), PRIVACY_URL)); }} chevron />
            <Row icon="business-outline" tint="purple" label={t("developedBy")} value={t("devqora")} last />
          </Card>
          <Text style={s.footnote}>{t("disclaimer")}</Text>
          <Text style={[s.footnote, { color: C.faint, fontSize: 11.5 }]}>{PHOTO_CREDITS}</Text>
        </>}
      </ScrollView>
    </KeyboardAvoidingView>

    {/* floating tab bar */}
    <View style={s.tabWrap} pointerEvents="box-none">
      <View style={s.tabBar}>
        {([["Home", t("tabHome"), "home"], ["Create", t("tabRecipe"), "sparkles"], ["Saved", t("tabSaved"), "heart"], ["Profile", t("tabProfile"), "person"]] as [Tab, string, string][]).map(([t, label, ic]) => {
          const active = tab === t;
          return <Pressable key={t} onPress={() => { setTab(t); tap(); }} style={[s.tabItem, active && s.tabItemActive]} accessibilityRole="tab" accessibilityState={{ selected: active }} accessibilityLabel={label}>
            <View>
              <Ionicons name={(active ? ic : `${ic}-outline`) as IconName} size={23} color={active ? C.ink : "#C9C9D6"} />
              {t === "Saved" && saved.length > 0 && !active && <View style={s.tabDot} />}
            </View>
          </Pressable>;
        })}
      </View>
    </View>

    <PremiumSheet visible={showPremium} onClose={() => setShowPremium(false)} sub={sub} t={t} brandFont={lang === "en"} privacyUrl={PRIVACY_URL} notify={notify} />

    {/* option picker sheet */}
    <Modal visible={!!picker} transparent animationType="slide" onRequestClose={() => setPicker(null)}>
      <Pressable style={s.backdrop} onPress={() => setPicker(null)} />
      {picker && <View style={s.sheet}>
        <View style={s.grabber} />
        <View style={s.sheetHead}>
          <Text style={s.sheetTitle}>{picker.title}</Text>
          <IconBtn icon="close" label="Close" onPress={() => setPicker(null)} />
        </View>
        <ScrollView style={{ maxHeight: 440 }} contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {picker.options.map(o => {
            const on = picker.value === o;
            return <Pressable key={o} style={[s.option, on && s.optionOn]} onPress={() => { picker.onPick(o); tap(); setPicker(null); }}>
              <Text style={[s.optionText, on && { color: C.brand }]}>{picker.label ? picker.label(o) : o}</Text>
              {on && <Ionicons name="checkmark-circle" size={22} color={C.brand} />}
            </Pressable>;
          })}
        </ScrollView>
      </View>}
    </Modal>
  </View>;
}

/* ---------- building blocks ---------- */
const TINTS = {
  green: ["rgba(16,144,96,0.16)", "#109060"], orange: ["rgba(234,106,31,0.16)", "#EA6A1F"], blue: ["rgba(59,111,224,0.16)", "#3B6FE0"],
  purple: ["rgba(124,92,224,0.16)", "#7C5CE0"], rose: ["rgba(226,71,95,0.16)", "#E2475F"], yellow: ["rgba(201,138,4,0.16)", "#C98A04"],
} as const;
type Tint = keyof typeof TINTS;
const TINT_ORDER: Tint[] = ["orange", "green", "blue", "purple", "rose", "yellow"];
function recipeLook(r: Recipe): { tint: Tint; icon: IconName; art: Photo } {
  const key = `${r.cuisine}${r.title}`;
  let h = 0; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const t = `${r.mealType} ${r.title} ${r.cuisine}`.toLowerCase();
  const [icon, art]: [IconName, Photo] = /dessert|cake|sweet|kheer|halwa|\bice\b/.test(t) ? ["ice-cream-outline", "cake"]
    : /breakfast|coffee|tea|pancake|toast|dosa|idli/.test(t) ? ["cafe-outline", "pancakes"]
    : /pizza|italian|pasta/.test(t) ? ["pizza-outline", "italian"]
    : /fish|prawn|shrimp|seafood/.test(t) ? ["fish-outline", "shrimp"]
    : /egg|omelette/.test(t) ? ["egg-outline", "egg"]
    : /snack|burger|sandwich/.test(t) ? ["fast-food-outline", "burger"]
    : /salad|spinach/.test(t) ? ["leaf-outline", "salad"]
    : /noodle|ramen|thai/.test(t) ? ["restaurant-outline", "noodles"]
    : /rice|biryani|pulao/.test(t) ? ["restaurant-outline", "rice"]
    : /curry|masala|dal|indian/.test(t) ? ["restaurant-outline", "curry"]
    : ["restaurant-outline", "pan"];
  return { tint: TINT_ORDER[h % TINT_ORDER.length], icon, art };
}

function Card({ children, style }: { children: React.ReactNode; style?: object }) { return <View style={[s.card, style]}>{children}</View>; }
function SectionHead({ title, count, action, onAction }: { title: string; count?: number; action?: string; onAction?: () => void }) {
  return <View style={s.sectionHead}>
    <Text style={s.sectionTitle}>{title}{count ? <Text style={s.sectionCount}>  {count}</Text> : null}</Text>
    {action && <Pressable onPress={onAction} hitSlop={8}><Text style={s.link}>{action}</Text></Pressable>}
  </View>;
}
function TintIcon({ icon, tint }: { icon: IconName; tint: Tint }) {
  return <View style={[s.tintIcon, { backgroundColor: TINTS[tint][0] }]}><Ionicons name={icon} size={18} color={TINTS[tint][1]} /></View>;
}
function IconBtn({ icon, label, onPress, color = C.text }: { icon: IconName; label: string; onPress: () => void; color?: string }) {
  return <Pressable onPress={onPress} style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.7 }]} accessibilityLabel={label} hitSlop={6}>
    <Ionicons name={icon} size={20} color={color} />
  </Pressable>;
}
function Pill({ label, icon, onPress, strong }: { label: string; icon: IconName; onPress: () => void; strong?: boolean }) {
  return <Pressable onPress={onPress} style={({ pressed }) => [s.pill, strong && s.pillStrong, pressed && { opacity: 0.75 }]}>
    <Ionicons name={icon} size={16} color={strong ? C.brand : C.text} /><Text style={[s.pillText, strong && { color: C.brand }]}>{label}</Text>
  </Pressable>;
}
function ChipRow({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.hScroll} contentContainerStyle={s.hRow}>
    {options.map(o => {
      const on = o === value;
      return <Pressable key={o} onPress={() => { onChange(o); tap(); }} style={[s.chip, on && s.chipSelected]} accessibilityState={{ selected: on }}>
        <Text style={[s.chipText, on && s.chipSelectedText]}>{L.opt(o)}</Text>
      </Pressable>;
    })}
  </ScrollView>;
}
function Check({ on }: { on: boolean }) {
  return <View style={[s.check, on && s.checkOn]}>{on && <Ionicons name="checkmark" size={15} color="#fff" />}</View>;
}
function Row({ icon, tint = "green", label, value, right, onPress, chevron, last, disabled }: {
  icon?: IconName; tint?: Tint; label: string; value?: string; right?: React.ReactNode; onPress?: () => void; chevron?: boolean; last?: boolean; disabled?: boolean;
}) {
  return <Pressable onPress={onPress} disabled={!onPress || disabled} style={({ pressed }) => [s.row, last && s.rowLast, pressed && onPress && { backgroundColor: C.fill }]}>
    {icon && <TintIcon icon={icon} tint={tint} />}
    <Text style={[s.rowLabel, { flex: 1 }, disabled && { color: C.faint }]}>{label}</Text>
    {value !== undefined && <Text style={s.rowValue} numberOfLines={1}>{value}</Text>}
    {right}
    {chevron && <Ionicons name="chevron-forward" size={17} color={C.faint} />}
  </Pressable>;
}
function Button({ label, onPress, loading, disabled, kind = "primary", style, icon }: {
  label: string; onPress: () => void; loading?: boolean; disabled?: boolean; kind?: "primary" | "secondary"; style?: object; icon?: IconName;
}) {
  const primary = kind === "primary";
  return <Pressable onPress={onPress} disabled={loading || disabled}
    style={({ pressed }) => [s.btn, primary ? s.btnPrimary : s.btnSecondary, (pressed || loading) && { opacity: 0.85, transform: [{ scale: 0.99 }] }, disabled && { opacity: 0.45 }, style]}>
    {loading && <ActivityIndicator color={primary ? "#fff" : C.brand} style={{ marginRight: 10 }} />}
    <Text style={[s.btnText, !primary && { color: C.brand }]}>{label}</Text>
    {icon && !loading && <View style={[s.btnIcon, !primary && { backgroundColor: C.card }]}><Ionicons name={icon} size={18} color={primary ? C.brand : C.brand} /></View>}
  </Pressable>;
}
function Stepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return <View style={s.stepper}>
    <Pressable style={s.stepBtn} onPress={() => { onChange(Math.max(1, value - 1)); tap(); }} accessibilityLabel="Fewer servings" hitSlop={6}>
      <Ionicons name="remove" size={18} color={value <= 1 ? C.faint : C.text} /></Pressable>
    <Text style={s.stepValue}>{value}</Text>
    <Pressable style={s.stepBtn} onPress={() => { onChange(Math.min(12, value + 1)); tap(); }} accessibilityLabel="More servings" hitSlop={6}>
      <Ionicons name="add" size={18} color={value >= 12 ? C.faint : C.text} /></Pressable>
  </View>;
}
function RecipeCard({ r, onPress, onHeart }: { r: Recipe; onPress: () => void; onHeart?: () => void }) {
  const look = recipeLook(r);
  return <Pressable onPress={onPress} onLongPress={onHeart} style={({ pressed }) => [s.rCard, pressed && { opacity: 0.9 }]}>
    <Image source={PHOTO[look.art]} style={s.heroImg} resizeMode="cover" />
    <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0.05)", "rgba(0,0,0,0.25)", "rgba(0,0,0,0.85)"]} locations={[0, 0.4, 1]} style={StyleSheet.absoluteFill} />
    <View style={{ flex: 1 }} />
    <Text style={s.rTitle} numberOfLines={2}>{r.title}</Text>
    <View style={s.rFoot}>
      <View style={s.rTime}><Ionicons name="time-outline" size={15} color="#fff" /><Text style={s.rTimeText}>{totalMinutes(r)} {L.t("min")}</Text>
        <Ionicons name="flame-outline" size={15} color="#fff" style={{ marginLeft: 10 }} /><Text style={s.rTimeText}>{r.nutrition.calories} {L.t("kcal")}</Text></View>
      <View style={s.rSee}><Text style={s.rSeeText}>{L.t("seeRecipe")}</Text><Ionicons name="arrow-forward" size={15} color={C.ink} /></View>
    </View>
    {onHeart && <Pressable onPress={onHeart} style={s.rHeart} hitSlop={6} accessibilityLabel="Remove from saved"><Ionicons name="heart" size={18} color={C.rose} /></Pressable>}
  </Pressable>;
}
function HistoryRow({ r, onPress }: { r: Recipe; onPress: () => void }) {
  const look = recipeLook(r);
  return <Pressable onPress={onPress} style={({ pressed }) => [s.hist, pressed && { opacity: 0.85 }]}>
    <Image source={PHOTO[look.art]} style={s.histArt} />
    <View style={{ flex: 1 }}>
      <Text style={s.histTitle} numberOfLines={1}>{r.title}</Text>
      <View style={s.histMeta}>
        <Ionicons name="flame" size={14} color="#FF8A3D" /><Text style={s.histMetaText}>{r.nutrition.calories} {L.t("kcal")}</Text>
        <Ionicons name="time" size={14} color={C.sub} /><Text style={s.histMetaText}>{totalMinutes(r)} {L.t("min")}</Text>
        <Ionicons name="grid" size={13} color={C.sub} /><Text style={s.histMetaText}>{r.ingredients.length} {L.t("ingShort")}</Text>
      </View>
    </View>
    <Ionicons name="chevron-forward" size={18} color={C.faint} />
  </Pressable>;
}
function Empty({ icon, title, text, action, onAction }: { icon: IconName; title: string; text: string; action?: string; onAction?: () => void }) {
  return <View style={s.empty}>
    <View style={s.emptyArt}><Ionicons name={icon} size={38} color={C.brand} /></View>
    <Text style={s.emptyTitle}>{title}</Text>
    <Text style={s.emptyText}>{text}</Text>
    {action && onAction && <Button style={{ marginTop: 20, alignSelf: "stretch" }} label={action} icon="arrow-forward" onPress={onAction} />}
  </View>;
}
function Credit() {
  return <Text style={s.credit}>{L.t("credit")}</Text>;
}

function RecipeView(p: {
  recipe: Recipe; loading: boolean; speaking: boolean; have: string[];
  onReport: () => void; onShop: () => void; onAnother: () => void; onCook: () => void; onSpeak: () => void;
}) {
  const { recipe } = p;
  const [section, setSection] = useState("Ingredients");
  const [ticked, setTicked] = useState<number[]>([]);
  const [imgState, setImgState] = useState<"loading" | "ok" | "failed">("loading");
  useEffect(() => { setSection("Ingredients"); setTicked([]); setImgState("loading"); }, [recipe.id]);
  const n = recipe.nutrition;
  const haveSet = new Set(p.have);
  const look = recipeLook(recipe);
  const facts: [IconName, Tint, string, string][] = [
    ["time-outline", "blue", `${totalMinutes(recipe)} ${L.t("min")}`, L.t("factTime")], ["people-outline", "orange", String(recipe.servings), L.t("factServes")],
    ["speedometer-outline", "purple", L.opt(recipe.difficulty), L.t("factLevel")], ["flame-outline", "rose", String(n.calories), L.t("kcal")],
  ];
  const macros: [string, string, Tint][] = [
    [L.t("calories"), `${n.calories}`, "orange"], [L.t("protein"), `${n.proteinGrams} g`, "blue"], [L.t("carbs"), `${n.carbsGrams} g`, "yellow"], [L.t("fat"), `${n.fatGrams} g`, "rose"],
  ];

  return <View>
    <View style={[s.hero, { backgroundColor: C.card }]}>
      {imgState !== "ok" && <Image source={PHOTO[look.art]} style={s.heroImg} resizeMode="cover" />}
      {imgState === "loading" && <ActivityIndicator color="#fff" style={{ position: "absolute", top: 14, right: 14 }} />}
      {imgState !== "failed" && <Image source={{ uri: dishImageUrl(recipe) }} style={[s.heroImg, imgState !== "ok" && { opacity: 0 }]} resizeMode="cover"
        onLoad={() => setImgState("ok")} onError={() => setImgState("failed")} accessibilityLabel={recipe.title} />}
      {!!(recipe.cuisine !== "Any" || recipe.mealType) && <View style={s.heroTag}>
        <Text style={s.heroTagText}>{[recipe.cuisine !== "Any" ? recipe.cuisine : "", recipe.mealType].filter(Boolean).join(" · ")}</Text>
      </View>}
    </View>
    <Text style={s.recipeTitle}>{recipe.title}</Text>
    {!!recipe.description && <Text style={s.lead}>{recipe.description}</Text>}

    <View style={s.facts}>
      {facts.map(([ic, t, v, k]) => <View key={k} style={s.fact}>
        <TintIcon icon={ic} tint={t} />
        <Text style={s.factValue} numberOfLines={1}>{v}</Text><Text style={s.factLabel}>{k}</Text>
      </View>)}
    </View>

    <View style={s.actionRow}>
      <Button style={{ flex: 1 }} icon="play" label={L.t("startCooking")} onPress={p.onCook} />
      <Pressable onPress={p.onShop} style={s.roundBtn} accessibilityLabel="Add to shopping list"><Ionicons name="cart-outline" size={22} color={C.text} /></Pressable>
      <Pressable onPress={p.onAnother} disabled={p.loading} style={s.roundBtn} accessibilityLabel="Something else">
        {p.loading ? <ActivityIndicator color={C.brand} /> : <Ionicons name="shuffle" size={22} color={C.text} />}
      </Pressable>
    </View>

    <View style={s.segment}>
      {(["Ingredients", "Method", "Nutrition"] as const).map(v => <Pressable key={v} onPress={() => { setSection(v); tap(); }} style={[s.segItem, section === v && s.segActive]} accessibilityState={{ selected: section === v }}>
        <Text style={[s.segText, section === v && s.segTextActive]} numberOfLines={1}>{L.t(v === "Ingredients" ? "ingredients" : v === "Method" ? "method" : "nutrition")}</Text>
      </Pressable>)}
    </View>

    {section === "Ingredients" && <>
      <Card>{recipe.ingredients.map((x, i) => {
        const done = ticked.includes(i);
        const owned = haveSet.has(x.name.trim().toLowerCase());
        return <Pressable key={i} style={[s.row, i === recipe.ingredients.length - 1 && s.rowLast]} onPress={() => setTicked(done ? ticked.filter(t => t !== i) : [...ticked, i])}>
          <Check on={done} />
          <Text style={[s.rowLabel, { flex: 1 }, done && s.done]}>{cap(x.name)}</Text>
          {owned && <View style={s.havePill}><Text style={s.haveText}>{L.t("haveIt")}</Text></View>}
          <Text style={s.qty}>{x.quantity}</Text>
        </Pressable>;
      })}</Card>
      <Text style={s.footnote}>{L.t("tickNote")}</Text>
    </>}

    {section === "Method" && <>
      <View style={s.sectionHeadTight}>
        <Text style={s.muted}>{L.t("stepsMeta", { n: recipe.steps.length, m: totalMinutes(recipe) })}</Text>
        <Pill label={p.speaking ? L.t("stop") : L.t("readAloud")} icon={p.speaking ? "stop" : "volume-high-outline"} strong onPress={p.onSpeak} />
      </View>
      {recipe.steps.map((x, i) => <View key={i} style={s.stepCard}>
        <View style={s.stepNum}><Text style={s.stepNumText}>{i + 1}</Text></View>
        <Text style={s.stepText}>{x}</Text>
      </View>)}
    </>}

    {section === "Nutrition" && <>
      <View style={s.macroGrid}>
        {macros.map(([k, v, t]) => <View key={k} style={[s.macro, { backgroundColor: TINTS[t][0] }]}>
          <Text style={[s.macroValue, { color: TINTS[t][1] }]}>{v}</Text>
          <Text style={s.macroLabel}>{k}</Text>
        </View>)}
      </View>
      <Text style={s.footnote}>{L.t("perServing")}</Text>
    </>}

    {recipe.tips.length > 0 && <>
      <SectionHead title={L.t("tips")} />
      <Card>{recipe.tips.map((t, i) => <View key={i} style={[s.row, i === recipe.tips.length - 1 && s.rowLast, { alignItems: "flex-start" }]}>
        <TintIcon icon="bulb-outline" tint="yellow" /><Text style={[s.stepText, { flex: 1 }]}>{t}</Text>
      </View>)}</Card>
    </>}
    {!!recipe.allergenNotes && <View style={[s.notice, { marginTop: 16 }]}>
      <View style={s.noticeIcon}><Ionicons name="alert-circle-outline" size={18} color={C.warnText} /></View>
      <Text style={s.noticeText}>{recipe.allergenNotes}</Text>
    </View>}
    <Text style={[s.footnote, { marginTop: 18 }]}>{L.t("aiNote")}</Text>
    <View style={s.inlineActions}><Pill label={L.t("report")} icon="flag-outline" onPress={p.onReport} /></View>
  </View>;
}

const shadow = { shadowColor: "#0F172A", shadowOpacity: 0.07, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 3 };
const shadowSm = { shadowColor: "#0F172A", shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 };
const base = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: 20, paddingTop: Platform.OS === "android" ? 48 : 60, paddingBottom: 130 },

  homeHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  hello: { fontSize: 13.5, color: "#D4CCF5", fontWeight: "500" },
  homeTitle: { fontSize: 30, lineHeight: 38, fontWeight: "700", color: C.text, letterSpacing: -0.6, marginTop: 18 },
  headAvatar: { width: 50, height: 50, borderRadius: 25, backgroundColor: "#FFD3B5", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "rgba(255,255,255,0.25)" },
  langBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },
  headAvatarText: { color: C.ink, fontSize: 19, fontWeight: "800" },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16, minHeight: 44 },
  pageTitle: { fontSize: 30, fontWeight: "700", color: C.text, letterSpacing: -0.6 },
  headerActions: { flexDirection: "row", gap: 10, alignItems: "center" },
  iconBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },

  lead: { fontSize: 15.5, lineHeight: 23, color: C.sub, marginTop: 6 },
  muted: { fontSize: 14, lineHeight: 20, color: C.sub },
  link: { fontSize: 14, color: C.brand, fontWeight: "700" },
  credit: { textAlign: "center", fontSize: 13, color: C.faint, marginTop: 32, fontWeight: "500" },
  footnote: { fontSize: 13, lineHeight: 18, color: C.sub, marginTop: 10, marginHorizontal: 4 },

  notice: { flexDirection: "row", gap: 10, alignItems: "center", backgroundColor: C.warnBg, borderRadius: 18, padding: 12, marginBottom: 16 },
  noticeIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: "#3D3214", alignItems: "center", justifyContent: "center" },
  noticeText: { color: C.warnText, fontSize: 14, lineHeight: 19, flex: 1, fontWeight: "500" },

  searchPill: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "rgba(20,18,32,0.85)", borderRadius: 999, borderWidth: 1, borderColor: "rgba(255,255,255,0.08)", paddingLeft: 18, paddingRight: 6, height: 54 },
  searchInput: { flex: 1, fontSize: 15, color: C.text, paddingVertical: 12 },
  addBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" },

  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 26, marginBottom: 12 },
  sectionHeadTight: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  sectionTitle: { fontSize: 17, fontWeight: "700", color: C.text, letterSpacing: -0.2 },
  sectionCount: { fontSize: 15, fontWeight: "600", color: C.faint },

  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  hScroll: { marginHorizontal: -20, flexGrow: 0 },
  hRow: { paddingHorizontal: 20, gap: 8, paddingVertical: 2 },
  chip: { backgroundColor: C.card, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 11, borderWidth: 1, borderColor: C.line },
  chipSelected: { backgroundColor: C.brand, borderColor: C.brand },
  chipText: { fontSize: 14, color: C.text, fontWeight: "600" },
  chipSelectedText: { color: "#fff" },

  scanCard: { borderRadius: 28, padding: 20, marginTop: 24, overflow: "hidden", minHeight: 170, justifyContent: "center", backgroundColor: C.card },
  scanTitle: { fontSize: 20, lineHeight: 26, fontWeight: "700", color: "#fff" },
  scanText: { fontSize: 13.5, lineHeight: 19, color: "#4A4030", marginTop: 4 },
  scanBtns: { flexDirection: "row", gap: 8, marginTop: 14 },
  scanBtn: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#fff", borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9 },
  scanBtnGhost: { backgroundColor: "rgba(255,255,255,0.16)", borderWidth: 1, borderColor: "rgba(255,255,255,0.25)" },
  scanBtnText: { fontSize: 13.5, fontWeight: "700", color: C.ink },

  card: { backgroundColor: C.card, borderRadius: 24, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.04)" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 58, paddingHorizontal: 16, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
  rowLast: { borderBottomWidth: 0 },
  rowPad: { padding: 18 },
  rowLabel: { fontSize: 15.5, color: C.text, fontWeight: "500" },
  rowValue: { fontSize: 14.5, color: C.sub, maxWidth: "50%", fontWeight: "500" },
  rowInput: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 58, paddingLeft: 16, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
  fieldLabel: { fontSize: 15.5, color: C.text, minWidth: 88, maxWidth: 150, fontWeight: "500" },
  rowField: { flex: 1, fontSize: 15, color: C.text, textAlign: "right", paddingRight: 16, paddingVertical: 12 },
  tintIcon: { width: 34, height: 34, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  done: { color: C.faint, textDecorationLine: "line-through" },
  check: { width: 24, height: 24, borderRadius: 8, borderWidth: 2, borderColor: C.line, alignItems: "center", justifyContent: "center" },
  checkOn: { backgroundColor: C.brand, borderColor: C.brand },

  inlineActions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 12 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: C.card, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, ...shadowSm },
  pillStrong: { backgroundColor: C.brandSoft, shadowOpacity: 0, elevation: 0 },
  pillText: { fontSize: 13.5, fontWeight: "600", color: C.text },

  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", borderRadius: 999, minHeight: 58, paddingLeft: 24, paddingRight: 8 },
  btnPrimary: { backgroundColor: C.brand, ...shadowSm, shadowColor: C.brand, shadowOpacity: 0.3, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  btnSecondary: { backgroundColor: C.brandSoft, paddingRight: 24 },
  btnText: { color: "#fff", fontSize: 16.5, fontWeight: "700", flex: 1, textAlign: "center" },
  btnIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.card, alignItems: "center", justifyContent: "center" },

  stepper: { flexDirection: "row", alignItems: "center", backgroundColor: C.fill, borderRadius: 999, padding: 3 },
  stepBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: C.card, alignItems: "center", justifyContent: "center" },
  stepValue: { fontSize: 15, fontWeight: "700", color: C.text, minWidth: 30, textAlign: "center" },

  rCard: { width: "100%", height: 230, borderRadius: 28, padding: 18, overflow: "hidden", backgroundColor: C.card },
  rTitle: { fontSize: 24, lineHeight: 29, fontWeight: "700", color: "#fff", letterSpacing: -0.4 },
  grid: { gap: 14, marginTop: 18 },

  hero: { height: 230, borderRadius: 32, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  heroImg: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, width: "100%", height: "100%" },
  heroTag: { position: "absolute", left: 14, bottom: 14, backgroundColor: "rgba(22,27,36,0.9)", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  heroTagText: { fontSize: 12.5, fontWeight: "700", color: C.text },
  recipeTitle: { fontSize: 26, lineHeight: 32, fontWeight: "800", color: C.text, marginTop: 18, letterSpacing: -0.5 },
  facts: { flexDirection: "row", gap: 10, marginTop: 18 },
  fact: { flex: 1, backgroundColor: C.card, borderRadius: 18, paddingVertical: 12, alignItems: "center", gap: 6, ...shadowSm },
  factValue: { fontSize: 14.5, fontWeight: "700", color: C.text },
  factLabel: { fontSize: 11.5, color: C.sub, marginTop: -4, fontWeight: "500" },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 20, alignItems: "center" },
  roundBtn: { width: 58, height: 58, borderRadius: 29, backgroundColor: C.card, alignItems: "center", justifyContent: "center", ...shadowSm },

  segment: { flexDirection: "row", backgroundColor: C.fill, borderRadius: 999, padding: 4, marginTop: 24, marginBottom: 16 },
  segItem: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 999 },
  segActive: { backgroundColor: C.card, ...shadowSm },
  segText: { fontSize: 14, color: C.sub, fontWeight: "600" }, segTextActive: { color: C.text, fontWeight: "700" },

  qty: { fontSize: 14, color: C.sub, fontWeight: "600" },
  havePill: { backgroundColor: C.brandSoft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  haveText: { fontSize: 11.5, color: C.brandDark, fontWeight: "700" },
  stepCard: { flexDirection: "row", gap: 14, backgroundColor: C.card, borderRadius: 20, padding: 16, marginBottom: 10, ...shadowSm },
  stepNum: { width: 32, height: 32, borderRadius: 16, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" },
  stepNumText: { color: "#fff", fontSize: 14, fontWeight: "800" },
  stepText: { fontSize: 15.5, lineHeight: 23, color: C.text, flex: 1, marginTop: 4 },
  macroGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  macro: { width: "48.5%", flexGrow: 1, flexBasis: "45%", borderRadius: 20, padding: 18 },
  macroValue: { fontSize: 26, fontWeight: "800", letterSpacing: -0.5 },
  macroLabel: { fontSize: 13.5, color: C.text, fontWeight: "600", marginTop: 2 },

  loadingBox: { alignItems: "center", paddingVertical: 90, gap: 16 },
  loadingText: { fontSize: 15, color: C.sub, textAlign: "center", fontWeight: "500" },
  empty: { alignItems: "center", paddingVertical: 50, paddingHorizontal: 20 },
  emptyArt: { width: 96, height: 96, borderRadius: 32, backgroundColor: C.brandSoft, alignItems: "center", justifyContent: "center" },
  emptyTitle: { fontSize: 20, fontWeight: "800", color: C.text, marginTop: 18 },
  emptyText: { fontSize: 15, lineHeight: 22, color: C.sub, textAlign: "center", marginTop: 6 },

  profileRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  avatar: { width: 62, height: 62, borderRadius: 31, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#fff", fontSize: 24, fontWeight: "800" },
  profileName: { fontSize: 20, fontWeight: "800", color: C.text, padding: 0 },
  statsRow: { flexDirection: "row", backgroundColor: C.bg, borderRadius: 16, marginTop: 18, paddingVertical: 12 },
  stat: { flex: 1, alignItems: "center" },
  statDivider: { borderLeftWidth: 1, borderLeftColor: C.line },
  statValue: { fontSize: 19, fontWeight: "800", color: C.text },
  statLabel: { fontSize: 12.5, color: C.sub, fontWeight: "500", marginTop: 2 },
  statusPill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: C.fill, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, flexShrink: 0 },
  statusText: { fontSize: 13, color: C.text, fontWeight: "600" },
  dot: { width: 8, height: 8, borderRadius: 4 },

  tabWrap: { position: "absolute", left: 0, right: 0, bottom: Platform.OS === "ios" ? 28 : 18, alignItems: "center" },
  tabBar: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "rgba(28,26,40,0.96)", borderRadius: 999, padding: 7, borderWidth: 1, borderColor: "rgba(255,255,255,0.08)", ...shadow, shadowColor: "#000", shadowOpacity: 0.5 },
  tabItem: { alignItems: "center", justifyContent: "center", width: 54, height: 54, borderRadius: 27 },
  tabItemActive: { backgroundColor: "#FFFFFF" },
  tabDot: { position: "absolute", top: -1, right: -3, width: 8, height: 8, borderRadius: 4, backgroundColor: C.rose, borderWidth: 1.5, borderColor: "#1C1A28" },

  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)" },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 30, borderTopRightRadius: 30, paddingHorizontal: 20, paddingBottom: 34 },
  grabber: { width: 40, height: 5, borderRadius: 3, backgroundColor: C.line, alignSelf: "center", marginTop: 10 },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 14 },
  sheetTitle: { fontSize: 20, fontWeight: "800", color: C.text },
  option: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: C.card, borderRadius: 16, paddingHorizontal: 16, minHeight: 54, borderWidth: 1.5, borderColor: C.card },
  optionOn: { borderColor: C.brand, backgroundColor: C.brandSoft },
  optionText: { fontSize: 15.5, color: C.text, fontWeight: "600" },

  cookRoot: { flex: 1, backgroundColor: C.bg, paddingTop: Platform.OS === "android" ? 44 : 60 },
  cookBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20 },
  cookCounter: { fontSize: 15, fontWeight: "700", color: C.text },
  cookBars: { flexDirection: "row", gap: 5, paddingHorizontal: 20, marginTop: 18 },
  cookBarSeg: { flex: 1, height: 5, borderRadius: 3, backgroundColor: C.line },
  cookNum: { fontSize: 64, fontWeight: "800", color: C.brand, letterSpacing: -2 },
  cookStep: { fontSize: 25, lineHeight: 36, fontWeight: "600", color: C.text, marginTop: 8, letterSpacing: -0.3 },
  cookRecipe: { fontSize: 14, color: C.sub, marginTop: 24, fontWeight: "500" },
  cookFooter: { flexDirection: "row", gap: 12, padding: 20, paddingBottom: Platform.OS === "ios" ? 36 : 24, alignItems: "center" },
  cookBack: { width: 58, height: 58, borderRadius: 29, backgroundColor: C.card, alignItems: "center", justifyContent: "center", ...shadowSm },
  topGlow: { position: "absolute", top: Platform.OS === "android" ? -48 : -60, left: -20, right: -20, height: 380 },
  helloName: { fontSize: 18, color: C.text, fontWeight: "700", marginTop: 1 },
  langBadge: { position: "absolute", top: 4, right: 2, backgroundColor: C.brand, borderRadius: 8, paddingHorizontal: 4, paddingVertical: 1 },
  langBadgeText: { fontSize: 9, fontWeight: "800", color: "#fff" },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 18 },
  filterBtn: { width: 54, height: 54, borderRadius: 27, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" },
  cat: { alignItems: "center", width: 80, gap: 8 },
  catCircle: { width: 68, height: 68, borderRadius: 34, overflow: "hidden", borderWidth: 2.5, borderColor: "transparent", backgroundColor: C.card },
  catCircleOn: { borderColor: C.brand },
  catText: { fontSize: 13, color: C.sub, fontWeight: "500" },
  aiCard: { borderRadius: 32, padding: 16, marginTop: 24 },
  aiHead: { flexDirection: "row", alignItems: "center", gap: 14, padding: 4 },
  aiIcon: { width: 50, height: 50, borderRadius: 16, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  aiTitle: { flex: 1, fontSize: 16, lineHeight: 22, fontWeight: "600", color: C.ink },
  aiBox: { flexDirection: "row", flexWrap: "wrap", gap: 8, backgroundColor: "rgba(255,255,255,0.35)", borderRadius: 22, padding: 10, marginTop: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.5)" },
  aiChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.75)", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  aiChipText: { fontSize: 14, color: C.ink, fontWeight: "500" },
  aiSugg: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 12, paddingHorizontal: 4 },
  aiSuggLabel: { fontSize: 12.5, color: "#3A3350", fontWeight: "600", marginRight: 2 },
  aiSuggChip: { borderRadius: 999, borderWidth: 1, borderColor: "rgba(11,11,16,0.18)", paddingHorizontal: 10, paddingVertical: 5 },
  aiSuggText: { fontSize: 12.5, color: C.ink, fontWeight: "500" },
  genBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: C.ink, borderRadius: 999, height: 56, marginTop: 16 },
  genText: { fontSize: 16, fontWeight: "700", color: "#fff" },
  freeLeft: { textAlign: "center", fontSize: 13, color: C.ink, fontWeight: "600", marginTop: 12 },
  scanKicker: { fontSize: 13.5, lineHeight: 19, color: "#D2D2DE", marginTop: 4, fontWeight: "500" },
  hist: { flexDirection: "row", alignItems: "center", gap: 14, backgroundColor: C.card, borderRadius: 26, padding: 12, paddingRight: 16, marginBottom: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.04)" },
  histArt: { width: 60, height: 60, borderRadius: 18 },
  histTitle: { fontSize: 16, fontWeight: "700", color: C.text },
  histMeta: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6 },
  histMetaText: { fontSize: 12.5, color: C.sub, fontWeight: "500", marginRight: 8 },
  rTime: { flexDirection: "row", alignItems: "center", gap: 5 },
  rTimeText: { fontSize: 13.5, color: "#fff", fontWeight: "500" },
  rSee: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#fff", borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  rSeeText: { fontSize: 13, color: C.ink, fontWeight: "700" },
  rHeart: { position: "absolute", top: 14, right: 14, width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" },
  loadingArt: { width: 150, height: 150, borderRadius: 75, marginBottom: 6 },

  onRoot: { flex: 1, backgroundColor: "#000" },
  onBottom: { paddingHorizontal: 22, paddingBottom: Platform.OS === "ios" ? 40 : 28 },
  onTitle: { flex: 1, fontSize: 40, lineHeight: 47, fontWeight: "800", color: "#fff", letterSpacing: -1 },
  onTile: { width: 112, height: 112, borderRadius: 26, overflow: "hidden", marginBottom: 6, borderWidth: 2, borderColor: "rgba(255,255,255,0.12)" },
  onText: { fontSize: 15, lineHeight: 22, color: "#B9B9C9", marginTop: 16 },
  onBtn: { flexDirection: "row", alignItems: "center", backgroundColor: "#1A1A22", borderRadius: 999, padding: 6, marginTop: 26, borderWidth: 1, borderColor: "rgba(255,255,255,0.06)" },
  onBtnIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" },
  onBtnText: { flex: 1, textAlign: "center", fontSize: 16.5, fontWeight: "700", color: "#fff" },
  onBtnArrows: { fontSize: 22, color: "#8A8AA0", paddingRight: 18, letterSpacing: -2 },
  rFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12 },
  catImg: { width: "100%", height: "100%" },
  onPhoto: { position: "absolute", top: 0, left: 0, right: 0, width: "100%", height: "68%" },
  onTileImg: { width: "100%", height: "100%" },
});
// English uses Plus Jakarta Sans; other languages use the phone's own font, which has their scripts.
const sFont = withFont(base);
const sSystem = base;
let s = sFont;

