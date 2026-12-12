import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ScrollViewInstance } from "react-native";
import {
  ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share,
  StatusBar, StyleSheet, Text, TextInput, View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import * as Speech from "expo-speech";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

const HOSTED_API_URL = "https://ai-recipe-generator-ig3r.onrender.com";
// On the web the app is served by the backend itself, so it talks to its own address.
const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL
  || (Platform.OS === "web" && typeof window !== "undefined" && /^https?:/.test(window.location.origin) ? window.location.origin : HOSTED_API_URL);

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
  // Two choices (e.g. Replace / Add): OK picks the last, Cancel the first.
  if (window.confirm(`${text}\n\nOK = ${actions[actions.length - 1].text}, Cancel = ${actions[0].text}`)) actions[actions.length - 1].onPress?.();
  else actions[0].onPress?.();
}
const REQUEST_TIMEOUT_MS = 90_000;
const VERSION = "2.0.0";

type Recipe = {
  id?: string; savedAt?: number;
  title: string; description: string; cuisine: string; mealType: string;
  prepMinutes: number; cookMinutes: number; servings: number; difficulty: string;
  ingredients: { name: string; quantity: string }[]; steps: string[];
  nutrition: { calories: number; proteinGrams: number; carbsGrams: number; fatGrams: number };
  tips: string[]; allergenNotes: string;
};
type ShopItem = { text: string; done: boolean };
type Tab = "Home" | "Create" | "Saved" | "Profile";
type ApiState = "checking" | "connected" | "missing-key" | "offline";
type IconName = React.ComponentProps<typeof Ionicons>["name"];

/* ---------- design tokens ---------- */
const C = {
  bg: "#0A0E0C", surface: "#121815", surface2: "#1A221E", line: "#26302B",
  text: "#F3F7F4", sub: "#A3B0A8", faint: "#6B7871",
  accent: "#FF7A45", accent2: "#FFB547", mint: "#6EE7A8", danger: "#FF6B6B",
};
const GRAD: [string, string] = ["#FF6B3D", "#FFA53D"];
const THUMBS: [string, string][] = [
  ["#FF6B3D", "#FFA53D"], ["#2BB673", "#8BE3B5"], ["#7C5CFF", "#C3A6FF"],
  ["#FF4E6A", "#FF9A8B"], ["#1FA2FF", "#7DD3FC"], ["#E8A317", "#F7D774"],
];

const KEYS = {
  saved: "ai-recipe-generator-saved-v1",
  prefs: "ai-recipe-generator-prefs-v1",
  shopping: "ai-recipe-generator-shopping-v1",
  history: "ai-recipe-generator-history-v1",
  server: "ai-recipe-generator-server-v1",
};
const CUISINES = ["Any", "Indian", "South Indian", "Italian", "Chinese", "Mexican", "Thai", "Mediterranean"];
const MEALS = ["Breakfast", "Lunch", "Dinner", "Snack", "Dessert"];
const DIETS = ["No restriction", "Vegetarian", "Vegan", "Eggetarian", "High protein", "Gluten-free", "Low carb"];
const LEVELS = ["Any", "Easy", "Medium", "Hard"];
const TIMES = ["Any", "15", "30", "45", "60"];
const SUGGESTIONS = ["eggs", "tomato", "onion", "rice", "paneer", "chicken", "spinach", "potato", "garlic", "pasta", "cheese", "lentils"];

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const totalMinutes = (r: Recipe) => (Number(r.prepMinutes) || 0) + (Number(r.cookMinutes) || 0);
const cleanUrl = (u: string) => u.trim().replace(/\/+$/, "");
const thumbFor = (t: string) => THUMBS[[...t].reduce((a, c) => a + c.charCodeAt(0), 0) % THUMBS.length];
const tap = () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); };
const splitList = (v: string) => v.split(/[,\n]/).map(x => x.trim().toLowerCase()).filter(Boolean);
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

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
    tips: Array.isArray(r.tips) ? r.tips : [], allergenNotes: r.allergenNotes || "",
  };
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
  const [showFilters, setShowFilters] = useState(true);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => { loadData(); }, []);
  useEffect(() => { checkApi(serverUrl); }, [serverUrl]);
  useEffect(() => { scrollRef.current?.scrollTo({ y: 0, animated: false }); }, [tab]);
  useEffect(() => {
    // Android back button goes to Home instead of closing the app.
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (cookStep !== null) { setCookStep(null); return true; }
      if (tab !== "Home") { setTab("Home"); return true; }
      return false;
    });
    return () => sub.remove();
  }, [tab, cookStep]);
  useEffect(() => () => { Speech.stop(); }, []);

  async function api_fetch(path: string, body?: unknown) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const r = await fetch(`${serverUrl}${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", ...(appToken ? { "x-app-token": appToken } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `Server error (${r.status})`);
      return data;
    } catch (e: any) {
      if (e?.name === "AbortError") throw new Error("The server took too long to answer. Try again.");
      if (e instanceof TypeError) throw new Error(`Can't reach the server at ${serverUrl}. Check Profile > Server.`);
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
      const [s, p, sh, h, sv] = await Promise.all([KEYS.saved, KEYS.prefs, KEYS.shopping, KEYS.history, KEYS.server].map(k => AsyncStorage.getItem(k)));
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
        // Older builds defaulted to the emulator address; move those installs to the hosted server.
        const url = v.url && !/10\.0\.2\.2/.test(v.url) ? v.url : DEFAULT_API_URL;
        setServerUrl(url); setServerDraft(url);
        if (v.token) setAppToken(v.token);
      }
    } catch { /* first launch or corrupt storage: keep defaults */ }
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

  async function generate(different = false) {
    const list = [...items, ...splitList(draft)];
    if (draft.trim()) addItems(draft);
    if (!list.length) { notify("Add ingredients", "Add at least one ingredient."); return; }
    tap();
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
      });
      const r = normalize(data.recipe);
      setRecipe(r); setTab("Create");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const nextHistory = [r, ...history.filter(h => h.title !== r.title)].slice(0, 15);
      setHistory(nextHistory); store(KEYS.history, nextHistory);
    } catch (e: any) {
      if (!different) setTab("Home");
      notify("Recipe generation failed", e.message || "Check your connection and server settings.");
    } finally { setLoading(false); }
  }

  async function detectIngredients(source: "camera" | "library") {
    const permission = source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      notify("Permission needed", source === "camera" ? "Allow camera access to photograph your ingredients." : "Allow photo access to pick an ingredient photo.");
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
      if (!found.length) { notify("No ingredients found", "Try a closer, brighter photo."); return; }
      const unsure = (data.uncertainItems || []).length ? `\n\nNot sure about: ${data.uncertainItems.join(", ")}` : "";
      notify("Ingredients detected", `${found.join(", ")}${unsure}`, [
        { text: "Replace", onPress: () => setItems(found.slice(0, 30)) },
        { text: "Add to list", onPress: () => setItems([...new Set([...items, ...found])].slice(0, 30)), style: "default" },
      ]);
    } catch (e: any) { notify("Image scan failed", e.message); } finally { setDetecting(false); }
  }

  const isSaved = !!recipe && saved.some(x => x.id === recipe.id || x.title === recipe.title);
  function toggleSave(r: Recipe | null = recipe) {
    if (!r) return;
    tap();
    const has = saved.some(x => x.id === r.id || x.title === r.title);
    persistSaved(has ? saved.filter(x => x.id !== r.id && x.title !== r.title) : [{ ...r, savedAt: Date.now() }, ...saved]);
  }
  function deleteSaved(r: Recipe) {
    notify("Remove recipe?", r.title, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => persistSaved(saved.filter(x => x.id !== r.id)) },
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
    notify("Shopping list updated", fresh.length
      ? `${fresh.length} item(s) added. Ingredients you already have were skipped.`
      : "You already have everything, or it's on your list.");
  }

  async function shareText(title: string, message: string) {
    try { await Share.share({ title, message }); } catch { /* user cancelled */ }
  }

  function speak(text: string) {
    Speech.stop();
    setSpeaking(true);
    Speech.speak(text, { rate: 0.95, onDone: () => setSpeaking(false), onStopped: () => setSpeaking(false), onError: () => setSpeaking(false) });
  }
  const stopSpeaking = () => { Speech.stop(); setSpeaking(false); };

  function saveProfile() {
    store(KEYS.prefs, { name: profileName, diet, avoid, cuisine, servings });
    tap();
    notify("Saved", "Your preferences are saved on this device and used for new recipes.");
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
  const status = {
    connected: { label: "AI online", color: C.mint },
    "missing-key": { label: "No AI key", color: C.accent2 },
    checking: { label: "Waking server", color: C.accent2 },
    offline: { label: "Offline", color: C.danger },
  }[api];
  const suggestions = SUGGESTIONS.filter(x => !items.includes(x)).slice(0, 8);

  /* ---------- cooking mode ---------- */
  if (recipe && cookStep !== null) {
    const step = recipe.steps[cookStep];
    const last = cookStep === recipe.steps.length - 1;
    return <View style={[s.root, s.cookRoot]}>
      <StatusBar barStyle="light-content" />
      <View style={s.rowBetween}>
        <IconButton icon="close" onPress={() => { stopSpeaking(); setCookStep(null); }} label="Exit cooking mode" />
        <Text style={s.cookCounter}>Step {cookStep + 1} of {recipe.steps.length}</Text>
        <IconButton icon={speaking ? "stop" : "volume-high-outline"} onPress={() => speaking ? stopSpeaking() : speak(step)} label="Read step aloud" />
      </View>
      <View style={s.progressTrack}>
        <LinearGradient colors={GRAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[s.progressFill, { width: `${((cookStep + 1) / recipe.steps.length) * 100}%` }]} />
      </View>
      <Text style={s.cookTitle} numberOfLines={1}>{recipe.title}</Text>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 20 }}>
        <Text style={s.cookBigNum}>{String(cookStep + 1).padStart(2, "0")}</Text>
        <Text style={s.cookStep}>{step}</Text>
      </ScrollView>
      <View style={s.row}>
        <Pressable style={[s.ghostBtn, { flex: 1 }, cookStep === 0 && { opacity: 0.35 }]} disabled={cookStep === 0}
          onPress={() => { stopSpeaking(); setCookStep(cookStep - 1); }}>
          <Ionicons name="chevron-back" size={18} color={C.text} /><Text style={s.ghostText}>Back</Text>
        </Pressable>
        <GradientButton style={{ flex: 1.4 }} icon={last ? "checkmark" : "chevron-forward"} iconRight
          label={last ? "Finish" : "Next step"}
          onPress={() => { stopSpeaking(); tap(); last ? setCookStep(null) : setCookStep(cookStep + 1); }} />
      </View>
    </View>;
  }

  return <View style={s.root}>
    <StatusBar barStyle="light-content" />
    {/* header */}
    <View style={s.header}>
      <View style={{ flex: 1 }}>
        <Text style={s.greet}>{greeting()},</Text>
        <Text style={s.name} numberOfLines={1}>{profileName}</Text>
      </View>
      <Pressable onPress={() => api === "connected" ? checkApi(serverUrl) : setTab("Profile")} style={s.statusPill}>
        <View style={[s.dot, { backgroundColor: status.color }]} /><Text style={s.statusText}>{status.label}</Text>
      </Pressable>
      <Pressable onPress={() => setTab("Profile")} accessibilityLabel="Profile">
        <LinearGradient colors={GRAD} style={s.avatar}><Text style={s.avatarText}>{(profileName.trim()[0] || "C").toUpperCase()}</Text></LinearGradient>
      </Pressable>
    </View>

    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView ref={scrollRef} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

        {tab === "Home" && <>
          {api === "offline" && <Pressable style={s.banner} onPress={() => setTab("Profile")}>
            <Ionicons name="cloud-offline-outline" size={18} color="#FFD8C2" />
            <Text style={s.bannerText}>Can't reach the recipe server. Tap to check the server address.</Text>
          </Pressable>}

          <LinearGradient colors={["#2A1A12", "#14100D"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
            <View style={s.heroBadge}><Ionicons name="sparkles" size={12} color={C.accent2} /><Text style={s.heroBadgeText}>AI CHEF</Text></View>
            <Text style={s.heroTitle}>What's in your{"\n"}kitchen today?</Text>
            <Text style={s.heroSub}>Add what you have. We'll turn it into a recipe you'll love.</Text>
            <View style={s.scanRow}>
              <ScanTile icon="camera-outline" label={detecting ? "Scanning…" : "Snap fridge"} onPress={() => detectIngredients("camera")} disabled={detecting} />
              <ScanTile icon="images-outline" label="From gallery" onPress={() => detectIngredients("library")} disabled={detecting} />
            </View>
          </LinearGradient>

          <Card>
            <View style={s.rowBetween}>
              <SectionTitle icon="basket-outline" title="Your ingredients" />
              {items.length > 0 && <Pressable onPress={() => setItems([])}><Text style={s.link}>Clear all</Text></Pressable>}
            </View>
            <View style={s.chips}>
              {items.map(x => <Pressable key={x} onPress={() => removeItem(x)} style={s.tagChip} accessibilityLabel={`Remove ${x}`}>
                <Text style={s.tagText}>{x}</Text><Ionicons name="close" size={13} color={C.sub} />
              </Pressable>)}
              {items.length === 0 && <Text style={s.muted}>Nothing yet. Type below or tap a suggestion.</Text>}
            </View>
            <View style={s.inputRow}>
              <TextInput style={s.inputFlex} value={draft} onChangeText={setDraft} onSubmitEditing={() => addItems(draft)}
                placeholder="Add an ingredient…" placeholderTextColor={C.faint} returnKeyType="done" blurOnSubmit={false} />
              <Pressable onPress={() => addItems(draft)} style={s.addBtn} accessibilityLabel="Add ingredient">
                <Ionicons name="add" size={22} color="#1A0E07" />
              </Pressable>
            </View>
            {suggestions.length > 0 && <>
              <Text style={s.miniLabel}>Quick add</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {suggestions.map(x => <Pressable key={x} onPress={() => addItems(x)} style={s.suggestChip}>
                  <Ionicons name="add" size={13} color={C.accent} /><Text style={s.suggestText}>{x}</Text>
                </Pressable>)}
              </ScrollView>
            </>}
          </Card>

          <Card>
            <Pressable style={s.rowBetween} onPress={() => setShowFilters(!showFilters)}>
              <SectionTitle icon="options-outline" title="Preferences" />
              <Ionicons name={showFilters ? "chevron-up" : "chevron-down"} size={18} color={C.sub} />
            </Pressable>
            {!showFilters && <Text style={s.muted}>{[cuisine, meal, diet !== "No restriction" ? diet : "", level !== "Any" ? level : "", maxTime !== "Any" ? `≤${maxTime} min` : "", `${servings} servings`].filter(Boolean).join(" · ")}</Text>}
            {showFilters && <>
              <Text style={s.miniLabel}>Cuisine</Text><ChipScroll values={CUISINES} value={cuisine} onChange={setCuisine} />
              <Text style={s.miniLabel}>Meal</Text><ChipScroll values={MEALS} value={meal} onChange={setMeal} />
              <Text style={s.miniLabel}>Diet</Text><ChipScroll values={DIETS} value={diet} onChange={setDiet} />
              <Text style={s.miniLabel}>Difficulty</Text><Segmented values={LEVELS} value={level} onChange={setLevel} />
              <Text style={s.miniLabel}>Max time (minutes)</Text><Segmented values={TIMES} value={maxTime} onChange={setMaxTime} />
              <View style={[s.rowBetween, { marginTop: 16 }]}>
                <View><Text style={s.miniLabelTight}>Servings</Text><Text style={s.faintSmall}>1 to 12 people</Text></View>
                <Stepper value={servings} onChange={setServings} />
              </View>
              <Text style={s.miniLabel}>Allergies / avoid</Text>
              <View style={s.inputRow}>
                <Ionicons name="warning-outline" size={16} color={C.faint} style={{ marginLeft: 12 }} />
                <TextInput style={s.inputFlex} value={avoid} onChangeText={setAvoid} placeholder="e.g. peanuts, shellfish" placeholderTextColor={C.faint} />
              </View>
            </>}
          </Card>

          <GradientButton style={{ marginTop: 18 }} big icon="sparkles" label={loading ? "Cooking up ideas…" : "Generate my recipe"} loading={loading} onPress={() => generate(false)} />

          {history.length > 0 && <>
            <SectionHeader title="Recently generated" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingRight: 8 }}>
              {history.slice(0, 8).map(r => <MiniCard key={r.id} r={r} onPress={() => { setRecipe(r); setTab("Create"); }} />)}
            </ScrollView>
          </>}
          <Credit />
        </>}

        {tab === "Create" && <>{loading && !recipe
          ? <LoadingRecipe />
          : recipe
            ? <RecipeView recipe={recipe} saved={isSaved} loading={loading} speaking={speaking} have={items}
                onSave={() => toggleSave()} onShop={() => addToShopping(recipe)}
                onShare={() => shareText(recipe.title, recipeAsText(recipe))}
                onAnother={() => generate(true)} onCook={() => { tap(); setCookStep(0); }}
                onSpeak={() => speaking ? stopSpeaking() : speak(recipe.steps.map((x, i) => `Step ${i + 1}. ${x}`).join(" "))} />
            : <Empty icon="restaurant-outline" title="No recipe yet" text="Add your ingredients on Home and tap Generate."
                action="Go to ingredients" onAction={() => setTab("Home")} />}
        </>}

        {tab === "Saved" && <>
          <Text style={s.pageTitle}>Saved recipes</Text>
          <Text style={s.pageSub}>{saved.length ? `${saved.length} recipe${saved.length > 1 ? "s" : ""} in your cookbook` : "Your personal cookbook"}</Text>
          {saved.length > 0 && <View style={[s.inputRow, { marginTop: 16 }]}>
            <Ionicons name="search" size={16} color={C.faint} style={{ marginLeft: 12 }} />
            <TextInput style={s.inputFlex} value={search} onChangeText={setSearch} placeholder="Search name, cuisine or ingredient" placeholderTextColor={C.faint} />
          </View>}
          {saved.length === 0
            ? <Empty icon="heart-outline" title="Nothing saved yet" text="Tap the heart on any recipe and it stays here, even offline." />
            : filteredSaved.length === 0 ? <Text style={[s.muted, { marginTop: 16 }]}>No saved recipe matches "{search}".</Text>
            : <View style={s.grid}>{filteredSaved.map(r => <GridCard key={r.id} r={r}
                onPress={() => { setRecipe(r); setTab("Create"); }} onLongPress={() => deleteSaved(r)} />)}</View>}
          {saved.length > 0 && <Text style={[s.faintSmall, { textAlign: "center", marginTop: 16 }]}>Long-press a recipe to remove it.</Text>}
        </>}

        {tab === "Profile" && <>
          <LinearGradient colors={["#2A1A12", "#14100D"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.profileCard}>
            <LinearGradient colors={GRAD} style={s.avatarBig}><Text style={s.avatarBigText}>{(profileName.trim()[0] || "C").toUpperCase()}</Text></LinearGradient>
            <Text style={s.profileName}>{profileName}</Text>
            <Text style={s.faintSmall}>{diet}{avoid ? ` · avoids ${avoid}` : ""}</Text>
            <View style={s.statsRow}>
              <Stat value={saved.length} label="Saved" /><Stat value={history.length} label="Generated" /><Stat value={shopping.filter(x => !x.done).length} label="To buy" />
            </View>
          </LinearGradient>

          <Card>
            <View style={s.rowBetween}>
              <SectionTitle icon="cart-outline" title="Shopping list" />
              {shopping.length > 0 && <Pressable onPress={() => shareText("Shopping list", shopping.filter(x => !x.done).map(x => `• ${x.text}`).join("\n"))}>
                <Ionicons name="share-social-outline" size={20} color={C.accent} /></Pressable>}
            </View>
            {shopping.length === 0 ? <Text style={s.muted}>Open a recipe and tap the cart. Things you already have are skipped.</Text>
              : shopping.map((item, i) => <Pressable key={`${item.text}-${i}`} style={s.checkRow}
                  onPress={() => persistShopping(shopping.map((x, j) => j === i ? { ...x, done: !x.done } : x))}>
                  <Ionicons name={item.done ? "checkmark-circle" : "ellipse-outline"} size={22} color={item.done ? C.mint : C.faint} />
                  <Text style={[s.checkText, item.done && s.checkDone]}>{item.text}</Text>
                </Pressable>)}
            {shopping.length > 0 && <View style={[s.row, { marginTop: 12 }]}>
              <Pressable style={[s.ghostBtn, { flex: 1 }]} onPress={() => persistShopping(shopping.filter(x => !x.done))}><Text style={s.ghostText}>Remove ticked</Text></Pressable>
              <Pressable style={[s.ghostBtn, { flex: 1 }]} onPress={() => notify("Clear the whole list?", "", [{ text: "Cancel", style: "cancel" }, { text: "Clear", style: "destructive", onPress: () => persistShopping([]) }])}>
                <Text style={[s.ghostText, { color: C.danger }]}>Clear all</Text></Pressable>
            </View>}
          </Card>

          <Card>
            <SectionTitle icon="person-outline" title="Preferences" />
            <Text style={s.miniLabel}>Display name</Text>
            <TextInput style={s.input} value={profileName} onChangeText={setProfileName} placeholderTextColor={C.faint} />
            <Text style={s.miniLabel}>Default diet</Text><ChipScroll values={DIETS} value={diet} onChange={setDiet} />
            <Text style={s.miniLabel}>Default cuisine</Text><ChipScroll values={CUISINES} value={cuisine} onChange={setCuisine} />
            <View style={[s.rowBetween, { marginTop: 16 }]}><Text style={s.miniLabelTight}>Default servings</Text><Stepper value={servings} onChange={setServings} /></View>
            <Text style={s.miniLabel}>Always avoid</Text>
            <TextInput style={s.input} value={avoid} onChangeText={setAvoid} placeholder="e.g. peanuts, shellfish" placeholderTextColor={C.faint} />
            <GradientButton style={{ marginTop: 18 }} label="Save preferences" icon="checkmark" onPress={saveProfile} />
          </Card>

          <Card>
            <View style={s.rowBetween}>
              <SectionTitle icon="server-outline" title="Server" />
              <View style={s.statusPillSmall}><View style={[s.dot, { backgroundColor: status.color }]} /><Text style={s.statusText}>{status.label}</Text></View>
            </View>
            <Text style={s.miniLabel}>Address</Text>
            <TextInput style={s.input} value={serverDraft} onChangeText={setServerDraft} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://your-api.onrender.com" placeholderTextColor={C.faint} />
            <Text style={s.miniLabel}>App token (optional)</Text>
            <TextInput style={s.input} value={appToken} onChangeText={setAppToken} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="Only if the server sets APP_API_TOKEN" placeholderTextColor={C.faint} />
            <View style={[s.row, { marginTop: 14 }]}>
              <Pressable style={[s.ghostBtn, { flex: 1 }]} onPress={() => { setServerDraft(DEFAULT_API_URL); }}><Text style={s.ghostText}>Use default</Text></Pressable>
              <Pressable style={[s.ghostBtn, { flex: 1, borderColor: C.accent }]} onPress={saveServer}><Text style={[s.ghostText, { color: C.accent }]}>Save & test</Text></Pressable>
            </View>
            <Text style={s.faintSmall}>The free server can take about 50 seconds to wake up after being idle.</Text>
          </Card>
          <Text style={[s.faintSmall, { textAlign: "center", marginTop: 16 }]}>Nutrition values are estimates. Always verify ingredients, allergens and food safety.</Text>
          <Credit />
        </>}
      </ScrollView>
    </KeyboardAvoidingView>

    {/* floating tab bar */}
    <View style={s.navWrap} pointerEvents="box-none">
      <View style={s.nav}>
        {([["Home", "home"], ["Create", "sparkles"], ["Saved", "heart"], ["Profile", "person"]] as [Tab, string][]).map(([t, ic]) => {
          const active = tab === t;
          return <Pressable key={t} onPress={() => { setTab(t); }} style={s.navItem} accessibilityRole="tab" accessibilityState={{ selected: active }}>
            {active
              ? <LinearGradient colors={GRAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.navActive}>
                  <Ionicons name={ic as IconName} size={18} color="#1A0E07" /><Text style={s.navActiveText}>{t}</Text>
                </LinearGradient>
              : <View style={s.navIdle}>
                  <Ionicons name={`${ic}-outline` as IconName} size={21} color={C.faint} />
                  {t === "Saved" && saved.length > 0 && <View style={s.badge}><Text style={s.badgeText}>{saved.length > 9 ? "9+" : saved.length}</Text></View>}
                </View>}
          </Pressable>;
        })}
      </View>
    </View>
  </View>;
}

/* ---------- building blocks ---------- */
function Card({ children }: { children: React.ReactNode }) { return <View style={s.card}>{children}</View>; }
function SectionTitle({ icon, title }: { icon: IconName; title: string }) {
  return <View style={s.sectionTitleRow}><View style={s.sectionIcon}><Ionicons name={icon} size={15} color={C.accent} /></View><Text style={s.sectionTitle}>{title}</Text></View>;
}
function SectionHeader({ title }: { title: string }) { return <Text style={s.sectionHeader}>{title}</Text>; }
function IconButton({ icon, onPress, label, active }: { icon: IconName; onPress: () => void; label: string; active?: boolean }) {
  return <Pressable onPress={onPress} style={[s.iconBtn, active && { backgroundColor: "#3A1F14", borderColor: C.accent }]} accessibilityLabel={label}>
    <Ionicons name={icon} size={20} color={active ? C.accent : C.text} />
  </Pressable>;
}
function GradientButton({ label, icon, onPress, loading, style, big, iconRight }: {
  label: string; icon?: IconName; onPress: () => void; loading?: boolean; style?: object; big?: boolean; iconRight?: boolean;
}) {
  return <Pressable onPress={onPress} disabled={loading} style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }, style]}>
    <LinearGradient colors={GRAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.gradBtn, big && s.gradBtnBig]}>
      {loading ? <ActivityIndicator color="#1A0E07" /> : (icon && !iconRight) ? <Ionicons name={icon} size={big ? 20 : 17} color="#1A0E07" /> : null}
      <Text style={[s.gradText, big && { fontSize: 17 }]}>{label}</Text>
      {!loading && icon && iconRight && <Ionicons name={icon} size={17} color="#1A0E07" />}
    </LinearGradient>
  </Pressable>;
}
function ScanTile({ icon, label, onPress, disabled }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [s.scanTile, pressed && { opacity: 0.8 }]}>
    <View style={s.scanIcon}><Ionicons name={icon} size={20} color={C.accent2} /></View><Text style={s.scanText}>{label}</Text>
  </Pressable>;
}
function ChipScroll({ values, value, onChange }: { values: string[]; value: string; onChange: (v: string) => void }) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
    {values.map(v => <Pressable key={v} onPress={() => { onChange(v); tap(); }} style={[s.chip, value === v && s.chipActive]} accessibilityState={{ selected: value === v }}>
      <Text style={[s.chipText, value === v && s.chipTextActive]}>{v}</Text>
    </Pressable>)}
  </ScrollView>;
}
function Segmented({ values, value, onChange }: { values: string[]; value: string; onChange: (v: string) => void }) {
  return <View style={s.segment}>{values.map(v =>
    <Pressable key={v} onPress={() => { onChange(v); tap(); }} style={[s.segItem, value === v && s.segActive]} accessibilityState={{ selected: value === v }}>
      <Text style={[s.segText, value === v && s.segTextActive]}>{v}</Text>
    </Pressable>)}</View>;
}
function Stepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return <View style={s.stepper}>
    <Pressable style={s.stepBtn} onPress={() => { onChange(Math.max(1, value - 1)); tap(); }} accessibilityLabel="Fewer servings"><Ionicons name="remove" size={18} color={C.text} /></Pressable>
    <Text style={s.stepValue}>{value}</Text>
    <Pressable style={s.stepBtn} onPress={() => { onChange(Math.min(12, value + 1)); tap(); }} accessibilityLabel="More servings"><Ionicons name="add" size={18} color={C.text} /></Pressable>
  </View>;
}
function Thumb({ title, size, radius }: { title: string; size: number; radius: number }) {
  return <LinearGradient colors={thumbFor(title)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ height: size, borderRadius: radius, alignItems: "center", justifyContent: "center" }}>
    <Ionicons name="restaurant" size={size * 0.32} color="rgba(255,255,255,0.9)" />
  </LinearGradient>;
}
function MiniCard({ r, onPress }: { r: Recipe; onPress: () => void }) {
  return <Pressable onPress={onPress} style={s.miniCard}>
    <Thumb title={r.title} size={92} radius={14} />
    <Text style={s.miniTitle} numberOfLines={2}>{r.title}</Text>
    <Text style={s.faintSmall}>{totalMinutes(r)} min · {r.nutrition.calories} kcal</Text>
  </Pressable>;
}
function GridCard({ r, onPress, onLongPress }: { r: Recipe; onPress: () => void; onLongPress: () => void }) {
  return <Pressable onPress={onPress} onLongPress={onLongPress} style={s.gridCard}>
    <Thumb title={r.title} size={110} radius={16} />
    <Text style={s.miniTitle} numberOfLines={2}>{r.title}</Text>
    <View style={s.metaRowSmall}>
      <Ionicons name="time-outline" size={12} color={C.faint} /><Text style={s.faintSmall}>{totalMinutes(r)}m</Text>
      <Ionicons name="flame-outline" size={12} color={C.faint} /><Text style={s.faintSmall}>{r.nutrition.calories}</Text>
    </View>
  </Pressable>;
}
function Empty({ icon, title, text, action, onAction }: { icon: IconName; title: string; text: string; action?: string; onAction?: () => void }) {
  return <View style={s.empty}>
    <View style={s.emptyIcon}><Ionicons name={icon} size={30} color={C.accent} /></View>
    <Text style={s.emptyTitle}>{title}</Text><Text style={[s.muted, { textAlign: "center" }]}>{text}</Text>
    {action && onAction && <GradientButton style={{ marginTop: 18, alignSelf: "stretch" }} label={action} onPress={onAction} />}
  </View>;
}
function LoadingRecipe() {
  return <View>
    <View style={[s.skel, { height: 190, borderRadius: 24 }]} />
    <View style={s.loadingRow}><ActivityIndicator color={C.accent} /><Text style={s.loadingText}>Cooking up ideas… this takes a few seconds</Text></View>
    {[80, 60, 90, 70].map((w, i) => <View key={i} style={[s.skel, { width: `${w}%` }]} />)}
  </View>;
}
function Credit() {
  return <View style={s.credit}>
    <Text style={s.creditText}>Developed by <Text style={s.creditBrand}>Devqora</Text> and team</Text>
    <Text style={s.faintSmall}>AI Recipe Generator · v{VERSION}</Text>
  </View>;
}
function Stat({ value, label }: { value: number | string; label: string }) {
  return <View style={s.stat}><Text style={s.statValue}>{value}</Text><Text style={s.statLabel}>{label}</Text></View>;
}
function MetaPill({ icon, text }: { icon: IconName; text: string }) {
  return <View style={s.metaPill}><Ionicons name={icon} size={13} color="#1A0E07" /><Text style={s.metaPillText}>{text}</Text></View>;
}

function RecipeView(p: {
  recipe: Recipe; saved: boolean; loading: boolean; speaking: boolean; have: string[];
  onSave: () => void; onShop: () => void; onShare: () => void; onAnother: () => void; onCook: () => void; onSpeak: () => void;
}) {
  const { recipe } = p;
  const [section, setSection] = useState("Ingredients");
  const [ticked, setTicked] = useState<number[]>([]);
  useEffect(() => { setSection("Ingredients"); setTicked([]); }, [recipe.id]);
  const n = recipe.nutrition;
  const kcal = { p: n.proteinGrams * 4, c: n.carbsGrams * 4, f: n.fatGrams * 9 };
  const total = Math.max(1, kcal.p + kcal.c + kcal.f);
  const macros: [string, number, number, string][] = [
    ["Protein", n.proteinGrams, kcal.p / total, "#6EE7A8"], ["Carbs", n.carbsGrams, kcal.c / total, "#FFB547"], ["Fat", n.fatGrams, kcal.f / total, "#FF7A45"],
  ];
  const haveSet = new Set(p.have);

  return <View>
    <LinearGradient colors={thumbFor(recipe.title)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.recipeHero}>
      <View style={s.recipeHeroGlass}>
        <Text style={s.recipeKicker}>{[recipe.cuisine, recipe.mealType].filter(Boolean).join(" · ").toUpperCase()}</Text>
        <Text style={s.recipeTitle}>{recipe.title}</Text>
        {!!recipe.description && <Text style={s.recipeDesc}>{recipe.description}</Text>}
        <View style={s.metaRow}>
          <MetaPill icon="time-outline" text={`${totalMinutes(recipe)} min`} />
          <MetaPill icon="people-outline" text={`${recipe.servings} serv`} />
          <MetaPill icon="speedometer-outline" text={recipe.difficulty} />
          <MetaPill icon="flame-outline" text={`${n.calories} kcal`} />
        </View>
      </View>
    </LinearGradient>

    <View style={s.actionBar}>
      <IconButton icon={p.saved ? "heart" : "heart-outline"} active={p.saved} onPress={p.onSave} label="Save recipe" />
      <IconButton icon="cart-outline" onPress={p.onShop} label="Add to shopping list" />
      <IconButton icon="share-social-outline" onPress={p.onShare} label="Share recipe" />
      <Pressable onPress={p.onAnother} disabled={p.loading} style={[s.iconBtn, { flex: 1, flexDirection: "row", gap: 6 }]} accessibilityLabel="Try another recipe">
        {p.loading ? <ActivityIndicator color={C.text} /> : <Ionicons name="shuffle" size={18} color={C.text} />}
        <Text style={s.ghostText}>{p.loading ? "Thinking…" : "Try another"}</Text>
      </Pressable>
    </View>

    <GradientButton style={{ marginTop: 14 }} big icon="play" label="Start cooking mode" onPress={p.onCook} />

    <View style={{ marginTop: 18 }}><Segmented values={["Ingredients", "Steps", "Nutrition"]} value={section} onChange={setSection} /></View>

    {section === "Ingredients" && <Card>
      <View style={s.rowBetween}>
        <SectionTitle icon="basket-outline" title={`${recipe.ingredients.length} ingredients`} />
        <Text style={s.faintSmall}>{ticked.length}/{recipe.ingredients.length} ready</Text>
      </View>
      {recipe.ingredients.map((x, i) => {
        const done = ticked.includes(i);
        const owned = haveSet.has(x.name.trim().toLowerCase());
        return <Pressable key={i} style={s.ingRow} onPress={() => setTicked(done ? ticked.filter(t => t !== i) : [...ticked, i])}>
          <Ionicons name={done ? "checkmark-circle" : "ellipse-outline"} size={22} color={done ? C.mint : C.faint} />
          <Text style={[s.ingName, done && s.checkDone]}>{x.name}</Text>
          {owned && <View style={s.haveTag}><Text style={s.haveText}>have</Text></View>}
          <Text style={s.ingQty}>{x.quantity}</Text>
        </Pressable>;
      })}
    </Card>}

    {section === "Steps" && <Card>
      <View style={s.rowBetween}>
        <SectionTitle icon="list-outline" title={`${recipe.steps.length} steps`} />
        <Pressable onPress={p.onSpeak} style={s.speakChip}>
          <Ionicons name={p.speaking ? "stop" : "volume-high-outline"} size={15} color={C.accent} />
          <Text style={s.speakText}>{p.speaking ? "Stop" : "Read aloud"}</Text>
        </Pressable>
      </View>
      {recipe.steps.map((x, i) => <View key={i} style={s.timelineRow}>
        <View style={s.timelineCol}>
          <LinearGradient colors={GRAD} style={s.stepNum}><Text style={s.stepNumText}>{i + 1}</Text></LinearGradient>
          {i < recipe.steps.length - 1 && <View style={s.timelineLine} />}
        </View>
        <Text style={s.stepText}>{x}</Text>
      </View>)}
    </Card>}

    {section === "Nutrition" && <Card>
      <SectionTitle icon="nutrition-outline" title="Per serving (estimate)" />
      <View style={s.kcalRow}><Text style={s.kcalBig}>{n.calories}</Text><Text style={s.kcalUnit}>kcal</Text></View>
      <View style={s.macroBar}>{macros.map(([k, , frac, col]) => <View key={k} style={{ flex: Math.max(frac, 0.02), backgroundColor: col }} />)}</View>
      {macros.map(([k, g, frac, col]) => <View key={k} style={s.macroRow}>
        <View style={[s.dot, { backgroundColor: col, width: 10, height: 10 }]} />
        <Text style={s.macroName}>{k}</Text>
        <Text style={s.macroVal}>{g} g</Text>
        <Text style={s.macroPct}>{Math.round(frac * 100)}%</Text>
      </View>)}
    </Card>}

    {(recipe.tips.length > 0 || !!recipe.allergenNotes) && <Card>
      {recipe.tips.length > 0 && <>
        <SectionTitle icon="bulb-outline" title="Chef tips" />
        {recipe.tips.map((t, i) => <View key={i} style={s.tipRow}><Ionicons name="sparkles" size={13} color={C.accent2} style={{ marginTop: 3 }} /><Text style={s.tipText}>{t}</Text></View>)}
      </>}
      {!!recipe.allergenNotes && <View style={s.allergen}>
        <Ionicons name="alert-circle-outline" size={18} color={C.accent2} />
        <Text style={s.allergenText}>{recipe.allergenNotes}</Text>
      </View>}
    </Card>}
  </View>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { paddingTop: Platform.OS === "android" ? 46 : 60, paddingHorizontal: 20, paddingBottom: 12, flexDirection: "row", alignItems: "center", gap: 10 },
  greet: { color: C.sub, fontSize: 13 }, name: { color: C.text, fontSize: 20, fontWeight: "800", marginTop: 1 },
  statusPill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: C.surface, borderColor: C.line, borderWidth: 1, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 7 },
  statusPillSmall: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusText: { color: C.sub, fontSize: 11, fontWeight: "700" },
  dot: { width: 7, height: 7, borderRadius: 5 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" }, avatarText: { color: "#1A0E07", fontWeight: "900", fontSize: 16 },
  content: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 120 },

  banner: { flexDirection: "row", gap: 10, alignItems: "center", backgroundColor: "#3A1F14", borderRadius: 14, padding: 12, marginBottom: 12 },
  bannerText: { color: "#FFD8C2", fontSize: 12.5, fontWeight: "600", flex: 1 },
  hero: { borderRadius: 26, padding: 20, borderWidth: 1, borderColor: "#3A2618" },
  heroBadge: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", backgroundColor: "rgba(255,181,71,0.12)", paddingHorizontal: 9, paddingVertical: 5, borderRadius: 20 },
  heroBadgeText: { color: C.accent2, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  heroTitle: { color: C.text, fontSize: 30, lineHeight: 35, fontWeight: "900", marginTop: 12 },
  heroSub: { color: "#C9B8AC", fontSize: 13.5, lineHeight: 20, marginTop: 8 },
  scanRow: { flexDirection: "row", gap: 10, marginTop: 18 },
  scanTile: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "rgba(255,255,255,0.06)", borderColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderRadius: 16, padding: 12 },
  scanIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: "rgba(255,181,71,0.14)", alignItems: "center", justifyContent: "center" },
  scanText: { color: C.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },

  card: { backgroundColor: C.surface, borderColor: C.line, borderWidth: 1, borderRadius: 22, padding: 16, marginTop: 14 },
  sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 9 },
  sectionIcon: { width: 28, height: 28, borderRadius: 9, backgroundColor: "#2A1A12", alignItems: "center", justifyContent: "center" },
  sectionTitle: { color: C.text, fontSize: 16, fontWeight: "800" },
  sectionHeader: { color: C.text, fontSize: 18, fontWeight: "800", marginTop: 26, marginBottom: 12 },
  pageTitle: { color: C.text, fontSize: 30, fontWeight: "900", marginTop: 4 }, pageSub: { color: C.sub, fontSize: 13.5, marginTop: 4 },
  muted: { color: C.sub, fontSize: 13.5, lineHeight: 20, marginTop: 8 },
  faintSmall: { color: C.faint, fontSize: 11.5, marginTop: 4 },
  link: { color: C.accent, fontSize: 12.5, fontWeight: "800" },
  miniLabel: { color: C.sub, fontSize: 12, fontWeight: "700", marginTop: 16, marginBottom: 8 },
  miniLabelTight: { color: C.sub, fontSize: 12, fontWeight: "700" },
  row: { flexDirection: "row", gap: 10 }, rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },

  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 },
  tagChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: C.surface2, borderColor: C.line, borderWidth: 1, borderRadius: 20, paddingLeft: 12, paddingRight: 9, paddingVertical: 7 },
  tagText: { color: C.text, fontSize: 13, fontWeight: "600" },
  suggestChip: { flexDirection: "row", alignItems: "center", gap: 4, borderColor: "#3A2618", borderWidth: 1, borderStyle: "dashed", borderRadius: 20, paddingHorizontal: 11, paddingVertical: 7 },
  suggestText: { color: "#F0C9B5", fontSize: 12.5, fontWeight: "600" },
  inputRow: { flexDirection: "row", alignItems: "center", backgroundColor: C.bg, borderRadius: 14, borderColor: C.line, borderWidth: 1, marginTop: 14 },
  inputFlex: { flex: 1, color: C.text, fontSize: 15, paddingHorizontal: 12, paddingVertical: 12 },
  input: { backgroundColor: C.bg, borderRadius: 14, borderColor: C.line, borderWidth: 1, color: C.text, fontSize: 15, paddingHorizontal: 13, paddingVertical: 12 },
  addBtn: { width: 38, height: 38, borderRadius: 12, backgroundColor: C.accent, alignItems: "center", justifyContent: "center", marginRight: 5 },

  chip: { borderWidth: 1, borderColor: C.line, backgroundColor: C.surface2, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  chipActive: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.sub, fontSize: 12.5, fontWeight: "700" }, chipTextActive: { color: "#1A0E07" },
  segment: { flexDirection: "row", backgroundColor: C.bg, borderRadius: 14, padding: 4, borderColor: C.line, borderWidth: 1 },
  segItem: { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: "center" },
  segActive: { backgroundColor: C.surface2, borderColor: "#3A2618", borderWidth: 1 },
  segText: { color: C.faint, fontSize: 12.5, fontWeight: "700" }, segTextActive: { color: C.text },
  stepper: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: C.bg, borderRadius: 14, padding: 4, borderColor: C.line, borderWidth: 1 },
  stepBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" },
  stepValue: { color: C.text, fontSize: 17, fontWeight: "900", minWidth: 22, textAlign: "center" },

  gradBtn: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16 },
  gradBtnBig: { paddingVertical: 18, borderRadius: 20 },
  gradText: { color: "#1A0E07", fontWeight: "900", fontSize: 15 },
  ghostBtn: { flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: C.line, backgroundColor: C.surface2, borderRadius: 14, paddingVertical: 13 },
  ghostText: { color: C.text, fontSize: 13, fontWeight: "700" },
  iconBtn: { width: 48, height: 48, borderRadius: 15, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: "center", justifyContent: "center" },

  miniCard: { width: 150, backgroundColor: C.surface, borderColor: C.line, borderWidth: 1, borderRadius: 20, padding: 8, paddingBottom: 12 },
  miniTitle: { color: C.text, fontSize: 14, fontWeight: "800", marginTop: 10, marginHorizontal: 4 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 16 },
  gridCard: { width: "48%", backgroundColor: C.surface, borderColor: C.line, borderWidth: 1, borderRadius: 20, padding: 8, paddingBottom: 12 },
  metaRowSmall: { flexDirection: "row", alignItems: "center", gap: 4, marginHorizontal: 4 },

  empty: { alignItems: "center", paddingVertical: 40, paddingHorizontal: 20 },
  emptyIcon: { width: 70, height: 70, borderRadius: 24, backgroundColor: "#2A1A12", alignItems: "center", justifyContent: "center" },
  emptyTitle: { color: C.text, fontSize: 20, fontWeight: "900", marginTop: 16 },
  skel: { height: 16, borderRadius: 8, backgroundColor: C.surface2, marginTop: 14 },
  loadingRow: { flexDirection: "row", gap: 10, alignItems: "center", marginTop: 18 }, loadingText: { color: C.sub, fontSize: 13.5 },

  recipeHero: { borderRadius: 28, padding: 6 },
  recipeHeroGlass: { borderRadius: 23, padding: 18, paddingTop: 70, backgroundColor: "rgba(10,14,12,0.35)" },
  recipeKicker: { color: "rgba(255,255,255,0.85)", fontSize: 11, fontWeight: "900", letterSpacing: 1.4 },
  recipeTitle: { color: "#fff", fontSize: 28, lineHeight: 33, fontWeight: "900", marginTop: 6 },
  recipeDesc: { color: "rgba(255,255,255,0.88)", fontSize: 13.5, lineHeight: 20, marginTop: 8 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 14 },
  metaPill: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(255,255,255,0.88)", borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5 },
  metaPillText: { color: "#1A0E07", fontSize: 11.5, fontWeight: "800" },
  actionBar: { flexDirection: "row", gap: 10, marginTop: 14 },

  ingRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.line },
  ingName: { color: C.text, fontSize: 14, flex: 1, textTransform: "capitalize" },
  ingQty: { color: C.sub, fontSize: 13, fontWeight: "700", maxWidth: "40%", textAlign: "right" },
  haveTag: { backgroundColor: "rgba(110,231,168,0.12)", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  haveText: { color: C.mint, fontSize: 10.5, fontWeight: "800" },
  speakChip: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#2A1A12", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  speakText: { color: C.accent, fontSize: 12, fontWeight: "800" },
  timelineRow: { flexDirection: "row", gap: 12, marginTop: 14 },
  timelineCol: { alignItems: "center", width: 28 },
  timelineLine: { width: 2, flex: 1, backgroundColor: C.line, marginTop: 4 },
  stepNum: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  stepNumText: { color: "#1A0E07", fontWeight: "900", fontSize: 13 },
  stepText: { color: C.text, fontSize: 14.5, lineHeight: 22, flex: 1, paddingBottom: 6 },
  kcalRow: { flexDirection: "row", alignItems: "flex-end", gap: 6, marginTop: 14 },
  kcalBig: { color: C.text, fontSize: 44, fontWeight: "900", lineHeight: 48 }, kcalUnit: { color: C.sub, fontSize: 15, fontWeight: "700", marginBottom: 7 },
  macroBar: { flexDirection: "row", height: 12, borderRadius: 6, overflow: "hidden", marginTop: 14, gap: 2 },
  macroRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 },
  macroName: { color: C.text, fontSize: 14, flex: 1 }, macroVal: { color: C.text, fontSize: 14, fontWeight: "800" },
  macroPct: { color: C.faint, fontSize: 12.5, width: 40, textAlign: "right" },
  tipRow: { flexDirection: "row", gap: 8, marginTop: 10 }, tipText: { color: C.sub, fontSize: 13.5, lineHeight: 20, flex: 1 },
  allergen: { flexDirection: "row", gap: 10, backgroundColor: "rgba(255,181,71,0.08)", borderRadius: 14, padding: 12, marginTop: 14 },
  allergenText: { color: "#F3D9A6", fontSize: 13, lineHeight: 19, flex: 1 },

  profileCard: { borderRadius: 26, padding: 20, alignItems: "center", borderWidth: 1, borderColor: "#3A2618" },
  avatarBig: { width: 76, height: 76, borderRadius: 38, alignItems: "center", justifyContent: "center" },
  avatarBigText: { color: "#1A0E07", fontSize: 32, fontWeight: "900" },
  profileName: { color: C.text, fontSize: 22, fontWeight: "900", marginTop: 12 },
  statsRow: { flexDirection: "row", marginTop: 18, alignSelf: "stretch", backgroundColor: "rgba(255,255,255,0.05)", borderRadius: 18, paddingVertical: 12 },
  stat: { flex: 1, alignItems: "center" }, statValue: { color: C.text, fontSize: 22, fontWeight: "900" }, statLabel: { color: C.sub, fontSize: 11.5, marginTop: 2 },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.line },
  checkText: { color: C.text, fontSize: 14, flex: 1 }, checkDone: { color: C.faint, textDecorationLine: "line-through" },

  credit: { alignItems: "center", marginTop: 30, paddingTop: 18, borderTopWidth: 1, borderTopColor: C.line },
  creditText: { color: C.sub, fontSize: 12.5 }, creditBrand: { color: C.accent, fontWeight: "900" },

  navWrap: { position: "absolute", left: 0, right: 0, bottom: Platform.OS === "ios" ? 26 : 16, alignItems: "center" },
  nav: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(22,28,25,0.97)", borderColor: C.line, borderWidth: 1, borderRadius: 30, padding: 6,
    shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 12 },
  navItem: { borderRadius: 24 },
  navActive: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 11 },
  navActiveText: { color: "#1A0E07", fontWeight: "900", fontSize: 13 },
  navIdle: { paddingHorizontal: 16, paddingVertical: 11 },
  badge: { position: "absolute", top: 4, right: 8, backgroundColor: C.accent, borderRadius: 8, minWidth: 16, height: 16, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
  badgeText: { color: "#1A0E07", fontSize: 9.5, fontWeight: "900" },

  cookRoot: { paddingTop: Platform.OS === "android" ? 46 : 62, paddingHorizontal: 20, paddingBottom: 28 },
  cookCounter: { color: C.sub, fontSize: 13, fontWeight: "800" },
  progressTrack: { height: 6, backgroundColor: C.surface2, borderRadius: 3, marginTop: 18, overflow: "hidden" }, progressFill: { height: 6, borderRadius: 3 },
  cookTitle: { color: C.sub, fontSize: 14, fontWeight: "700", marginTop: 14 },
  cookBigNum: { color: C.accent, fontSize: 64, fontWeight: "900", opacity: 0.9 },
  cookStep: { color: C.text, fontSize: 25, lineHeight: 37, fontWeight: "700", marginTop: 6 },
});
