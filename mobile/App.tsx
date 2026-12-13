import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ScrollViewInstance } from "react-native";
import {
  ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Share,
  StatusBar, StyleSheet, Text, TextInput, View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import * as Speech from "expo-speech";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";

const HOSTED_API_URL = "https://ai-recipe-generator-ig3r.onrender.com";
// On the web the app is served by the backend itself, so it talks to its own address.
const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL
  || (Platform.OS === "web" && typeof window !== "undefined" && /^https?:/.test(window.location.origin) ? window.location.origin : HOSTED_API_URL);
const REQUEST_TIMEOUT_MS = 90_000;
const VERSION = "3.0.0";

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
  tips: string[]; allergenNotes: string;
};
type ShopItem = { text: string; done: boolean };
type Tab = "Home" | "Create" | "Saved" | "Profile";
type ApiState = "checking" | "connected" | "missing-key" | "offline";
type IconName = React.ComponentProps<typeof Ionicons>["name"];
type Picker = { title: string; options: string[]; value: string; onPick: (v: string) => void } | null;

/* ---------- design tokens: one brand colour, neutral greys, system type ---------- */
const C = {
  bg: "#F5F4F0", card: "#FFFFFF", text: "#1B1B18", sub: "#6E6D68", faint: "#A3A19B",
  line: "#E5E3DD", fill: "#EEEDE8", brand: "#C2491D", brandSoft: "#FBEDE6", ok: "#2E7D4F", warnBg: "#FFF6E0", warnText: "#7A5A00",
};
const SP = 16;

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
const SUGGESTIONS = ["eggs", "tomato", "onion", "rice", "paneer", "chicken", "spinach", "potato", "garlic", "pasta"];

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const totalMinutes = (r: Recipe) => (Number(r.prepMinutes) || 0) + (Number(r.cookMinutes) || 0);
const cleanUrl = (u: string) => u.trim().replace(/\/+$/, "");
const tap = () => { if (Platform.OS !== "web") Haptics.selectionAsync().catch(() => {}); };
const splitList = (v: string) => v.split(/[,\n]/).map(x => x.trim().toLowerCase()).filter(Boolean);
const timeLabel = (t: string) => t === "Any" ? "No limit" : `Up to ${t} min`;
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
  const [picker, setPicker] = useState<Picker>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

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
      const nextHistory = [r, ...history.filter(h => h.title !== r.title)].slice(0, 15);
      setHistory(nextHistory); store(KEYS.history, nextHistory);
    } catch (e: any) {
      if (!different) setTab("Home");
      notify("Couldn't create a recipe", e.message || "Check your connection and server settings.");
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
      notify("Ingredients found", `${found.join(", ")}${unsure}`, [
        { text: "Replace list", onPress: () => setItems(found.slice(0, 30)) },
        { text: "Add to list", onPress: () => setItems([...new Set([...items, ...found])].slice(0, 30)), style: "default" },
      ]);
    } catch (e: any) { notify("Couldn't read the photo", e.message); } finally { setDetecting(false); }
  }

  const isSaved = !!recipe && saved.some(x => x.id === recipe.id || x.title === recipe.title);
  function toggleSave() {
    if (!recipe) return;
    tap();
    persistSaved(isSaved ? saved.filter(x => x.id !== recipe.id && x.title !== recipe.title) : [{ ...recipe, savedAt: Date.now() }, ...saved]);
  }
  function deleteSaved(r: Recipe) {
    notify("Remove from saved?", r.title, [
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
    notify("Shopping list", fresh.length
      ? `Added ${fresh.length} item${fresh.length > 1 ? "s" : ""}. Ingredients you already have were skipped.`
      : "You already have everything, or it's already on your list.");
  }
  async function shareText(title: string, message: string) {
    try { await Share.share({ title, message }); } catch { /* cancelled */ }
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
    notify("Preferences saved", "They'll be used for new recipes.");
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
  const suggestions = SUGGESTIONS.filter(x => !items.includes(x)).slice(0, 6);
  const open = (title: string, options: string[], value: string, onPick: (v: string) => void) => setPicker({ title, options, value, onPick });

  /* ---------- cooking mode ---------- */
  if (recipe && cookStep !== null) {
    const step = recipe.steps[cookStep];
    const last = cookStep === recipe.steps.length - 1;
    return <View style={s.cookRoot}>
      <StatusBar barStyle="dark-content" />
      <View style={s.cookBar}>
        <Pressable onPress={() => { stopSpeaking(); setCookStep(null); }} hitSlop={10}><Text style={s.navLink}>Done</Text></Pressable>
        <Text style={s.cookCounter}>Step {cookStep + 1} of {recipe.steps.length}</Text>
        <Pressable onPress={() => speaking ? stopSpeaking() : speak(step)} hitSlop={10} accessibilityLabel="Read step aloud">
          <Ionicons name={speaking ? "stop-circle-outline" : "volume-medium-outline"} size={24} color={C.brand} />
        </Pressable>
      </View>
      <View style={s.progressTrack}><View style={[s.progressFill, { width: `${((cookStep + 1) / recipe.steps.length) * 100}%` }]} /></View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 24 }}>
        <Text style={s.cookRecipe}>{recipe.title}</Text>
        <Text style={s.cookStep}>{step}</Text>
      </ScrollView>
      <View style={s.cookFooter}>
        <Button kind="secondary" style={{ flex: 1 }} label="Previous" disabled={cookStep === 0}
          onPress={() => { stopSpeaking(); setCookStep(cookStep - 1); }} />
        <Button style={{ flex: 1 }} label={last ? "Finish" : "Next"}
          onPress={() => { stopSpeaking(); tap(); last ? setCookStep(null) : setCookStep(cookStep + 1); }} />
      </View>
    </View>;
  }

  const titles: Record<Tab, string> = { Home: "Cook", Create: "Recipe", Saved: "Saved", Profile: "Profile" };

  return <View style={s.root}>
    <StatusBar barStyle="dark-content" />
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView ref={scrollRef} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <View style={s.titleRow}>
          <Text style={s.largeTitle}>{titles[tab]}</Text>
          {tab === "Create" && recipe && <View style={s.headerActions}>
            <Pressable onPress={() => shareText(recipe.title, recipeAsText(recipe))} hitSlop={8} accessibilityLabel="Share"><Ionicons name="share-outline" size={23} color={C.brand} /></Pressable>
            <Pressable onPress={toggleSave} hitSlop={8} accessibilityLabel={isSaved ? "Remove from saved" : "Save"}><Ionicons name={isSaved ? "bookmark" : "bookmark-outline"} size={22} color={C.brand} /></Pressable>
          </View>}
        </View>

        {api !== "connected" && api !== "checking" && <Pressable style={[s.notice, { marginBottom: 8 }]} onPress={() => setTab("Profile")}>
          <Ionicons name="information-circle-outline" size={18} color={C.warnText} />
          <Text style={s.noticeText}>{statusText}. Recipes need the server. Tap to check settings.</Text>
        </Pressable>}

        {tab === "Home" && <>
          <Text style={s.lead}>Tell us what you have and we'll suggest something to make.</Text>

          <Section title="Ingredients" action={items.length ? "Clear" : undefined} onAction={() => setItems([])}>
            <View style={s.inputWrap}>
              <TextInput style={s.inputBare} value={draft} onChangeText={setDraft} onSubmitEditing={() => addItems(draft)}
                placeholder="Add an ingredient" placeholderTextColor={C.faint} returnKeyType="done" blurOnSubmit={false} />
              {!!draft.trim() && <Pressable onPress={() => addItems(draft)} hitSlop={8}><Text style={s.navLink}>Add</Text></Pressable>}
            </View>
            {items.length > 0 && <View style={s.tokens}>
              {items.map(x => <Pressable key={x} onPress={() => removeItem(x)} style={s.token} accessibilityLabel={`Remove ${x}`}>
                <Text style={s.tokenText}>{cap(x)}</Text><Ionicons name="close" size={14} color={C.sub} />
              </Pressable>)}
            </View>}
            {suggestions.length > 0 && <Text style={s.suggest}>
              <Text style={{ color: C.sub }}>Suggestions: </Text>
              {suggestions.map((x, i) => <Text key={x}><Text style={s.suggestLink} onPress={() => addItems(x)}>{x}</Text>{i < suggestions.length - 1 ? ", " : ""}</Text>)}
            </Text>}
          </Section>

          <Group>
            <Row icon="camera-outline" label={detecting ? "Reading photo…" : "Take a photo"} onPress={() => detectIngredients("camera")} disabled={detecting} chevron />
            <Row icon="image-outline" label="Choose from library" onPress={() => detectIngredients("library")} disabled={detecting} chevron last />
          </Group>
          <Text style={s.footnote}>We'll pick out the ingredients in the picture.</Text>

          <Text style={s.groupHeader}>Preferences</Text>
          <Group>
            <Row label="Cuisine" value={cuisine} onPress={() => open("Cuisine", CUISINES, cuisine, setCuisine)} chevron />
            <Row label="Meal" value={meal} onPress={() => open("Meal", MEALS, meal, setMeal)} chevron />
            <Row label="Diet" value={diet} onPress={() => open("Diet", DIETS, diet, setDiet)} chevron />
            <Row label="Difficulty" value={level} onPress={() => open("Difficulty", LEVELS, level, setLevel)} chevron />
            <Row label="Time" value={timeLabel(maxTime)} onPress={() => open("Time", TIMES, maxTime, setMaxTime)} chevron />
            <Row label="Servings" right={<Stepper value={servings} onChange={setServings} />} />
            <View style={s.rowInput}>
              <Text style={s.fieldLabel} numberOfLines={1}>Avoid</Text>
              <TextInput style={s.rowField} value={avoid} onChangeText={setAvoid} placeholder="e.g. peanuts" placeholderTextColor={C.faint} />
            </View>
          </Group>

          <Button style={{ marginTop: 24 }} label={loading ? "Finding a recipe…" : "Find a recipe"} loading={loading} onPress={() => generate(false)} />

          {history.length > 0 && <>
            <Text style={s.groupHeader}>Recent</Text>
            <Group>{history.slice(0, 5).map((r, i, a) => <RecipeRow key={r.id} r={r} last={i === a.length - 1} onPress={() => { setRecipe(r); setTab("Create"); }} />)}</Group>
          </>}
          <Credit />
        </>}

        {tab === "Create" && <>{loading && !recipe
          ? <View style={s.loadingBox}><ActivityIndicator color={C.brand} /><Text style={s.loadingText}>Finding a recipe that uses your ingredients…</Text></View>
          : recipe
            ? <RecipeView recipe={recipe} loading={loading} speaking={speaking} have={items}
                onShop={() => addToShopping(recipe)} onAnother={() => generate(true)} onCook={() => { tap(); setCookStep(0); }}
                onSpeak={() => speaking ? stopSpeaking() : speak(recipe.steps.map((x, i) => `Step ${i + 1}. ${x}`).join(" "))} />
            : <Empty icon="restaurant-outline" title="No recipe yet" text="Add your ingredients on the Cook tab, then tap Find a recipe."
                action="Go to Cook" onAction={() => setTab("Home")} />}
        </>}

        {tab === "Saved" && <>
          {saved.length > 0 && <View style={[s.inputWrap, s.searchWrap]}>
            <Ionicons name="search" size={17} color={C.faint} />
            <TextInput style={s.inputBare} value={search} onChangeText={setSearch} placeholder="Search" placeholderTextColor={C.faint} />
          </View>}
          {saved.length === 0
            ? <Empty icon="bookmark-outline" title="No saved recipes" text="Tap the bookmark on a recipe to keep it here. Saved recipes work offline." />
            : filteredSaved.length === 0 ? <Text style={s.footnote}>No results for "{search}".</Text>
            : <Group>{filteredSaved.map((r, i, a) => <RecipeRow key={r.id} r={r} last={i === a.length - 1}
                onPress={() => { setRecipe(r); setTab("Create"); }} onLongPress={() => deleteSaved(r)} />)}</Group>}
          {saved.length > 0 && <Text style={s.footnote}>Touch and hold a recipe to remove it.</Text>}
        </>}

        {tab === "Profile" && <>
          <Group>
            <View style={s.profileRow}>
              <View style={s.avatar}><Text style={s.avatarText}>{(profileName.trim()[0] || "C").toUpperCase()}</Text></View>
              <View style={{ flex: 1 }}>
                <TextInput style={s.profileName} value={profileName} onChangeText={setProfileName} placeholder="Your name" placeholderTextColor={C.faint} />
                <Text style={s.rowSub}>{saved.length} saved · {history.length} generated</Text>
              </View>
            </View>
          </Group>

          <Text style={s.groupHeader}>Shopping list</Text>
          <Group>
            {shopping.length === 0
              ? <View style={s.rowPad}><Text style={s.rowSub}>Empty. Open a recipe and tap Add to shopping list.</Text></View>
              : shopping.map((item, i) => <Pressable key={`${item.text}-${i}`} style={[s.row, i === shopping.length - 1 && s.rowLast]}
                  onPress={() => persistShopping(shopping.map((x, j) => j === i ? { ...x, done: !x.done } : x))}>
                  <Ionicons name={item.done ? "checkmark-circle" : "ellipse-outline"} size={22} color={item.done ? C.brand : C.faint} />
                  <Text style={[s.rowLabel, { flex: 1 }, item.done && s.done]}>{item.text}</Text>
                </Pressable>)}
          </Group>
          {shopping.length > 0 && <View style={s.inlineActions}>
            <Pressable onPress={() => shareText("Shopping list", shopping.filter(x => !x.done).map(x => `• ${x.text}`).join("\n"))}><Text style={s.navLink}>Share</Text></Pressable>
            <Pressable onPress={() => persistShopping(shopping.filter(x => !x.done))}><Text style={s.navLink}>Remove checked</Text></Pressable>
            <Pressable onPress={() => notify("Clear shopping list?", "", [{ text: "Cancel", style: "cancel" }, { text: "Clear", style: "destructive", onPress: () => persistShopping([]) }])}>
              <Text style={[s.navLink, { color: C.sub }]}>Clear</Text></Pressable>
          </View>}

          <Text style={s.groupHeader}>Defaults</Text>
          <Group>
            <Row label="Diet" value={diet} onPress={() => open("Default diet", DIETS, diet, setDiet)} chevron />
            <Row label="Cuisine" value={cuisine} onPress={() => open("Default cuisine", CUISINES, cuisine, setCuisine)} chevron />
            <Row label="Servings" right={<Stepper value={servings} onChange={setServings} />} />
            <View style={[s.rowInput, s.rowLast]}>
              <Text style={s.fieldLabel} numberOfLines={1}>Avoid</Text>
              <TextInput style={s.rowField} value={avoid} onChangeText={setAvoid} placeholder="e.g. peanuts" placeholderTextColor={C.faint} />
            </View>
          </Group>
          <Button style={{ marginTop: 12 }} kind="secondary" label="Save preferences" onPress={saveProfile} />

          <Text style={s.groupHeader}>Server</Text>
          <Group>
            <Row label="Status" right={<View style={s.statusRow}><View style={[s.dot, { backgroundColor: statusColor }]} /><Text style={{ fontSize: 16, color: C.sub }} numberOfLines={1}>{statusText}</Text></View>} />
            <View style={s.rowInput}>
              <Text style={s.fieldLabel} numberOfLines={1}>Address</Text>
              <TextInput style={s.rowField} value={serverDraft} onChangeText={setServerDraft} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholderTextColor={C.faint} />
            </View>
            <View style={[s.rowInput, s.rowLast]}>
              <Text style={s.fieldLabel} numberOfLines={1}>App token</Text>
              <TextInput style={s.rowField} value={appToken} onChangeText={setAppToken} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="Optional" placeholderTextColor={C.faint} />
            </View>
          </Group>
          <View style={s.inlineActions}>
            <Pressable onPress={saveServer}><Text style={s.navLink}>Save and test</Text></Pressable>
            <Pressable onPress={() => setServerDraft(DEFAULT_API_URL)}><Text style={[s.navLink, { color: C.sub }]}>Reset to default</Text></Pressable>
          </View>
          <Text style={s.footnote}>The hosted server can take up to a minute to start after a quiet period.</Text>

          <Text style={s.groupHeader}>About</Text>
          <Group>
            <Row label="Version" value={VERSION} />
            <Row label="Developed by" value="Devqora and team" last />
          </Group>
          <Text style={s.footnote}>Nutrition values are estimates. Always check ingredients and allergens.</Text>
        </>}
      </ScrollView>
    </KeyboardAvoidingView>

    {/* standard tab bar */}
    <View style={s.tabBar}>
      {([["Home", "Cook", "restaurant"], ["Create", "Recipe", "document-text"], ["Saved", "Saved", "bookmark"], ["Profile", "Profile", "person-circle"]] as [Tab, string, string][]).map(([t, label, ic]) => {
        const active = tab === t;
        return <Pressable key={t} onPress={() => { setTab(t); tap(); }} style={s.tabItem} accessibilityRole="tab" accessibilityState={{ selected: active }}>
          <View>
            <Ionicons name={(active ? ic : `${ic}-outline`) as IconName} size={24} color={active ? C.brand : C.faint} />
            {t === "Saved" && saved.length > 0 && !active && <View style={s.tabDot} />}
          </View>
          <Text style={[s.tabLabel, active && { color: C.brand }]}>{label}</Text>
        </Pressable>;
      })}
    </View>

    {/* option picker sheet */}
    <Modal visible={!!picker} transparent animationType="slide" onRequestClose={() => setPicker(null)}>
      <Pressable style={s.backdrop} onPress={() => setPicker(null)} />
      {picker && <View style={s.sheet}>
        <View style={s.grabber} />
        <View style={s.sheetHead}>
          <Text style={s.sheetTitle}>{picker.title}</Text>
          <Pressable onPress={() => setPicker(null)} hitSlop={10}><Text style={s.navLink}>Done</Text></Pressable>
        </View>
        <ScrollView style={{ maxHeight: 420 }}>
          {picker.options.map((o, i) => <Pressable key={o} style={[s.row, i === picker.options.length - 1 && s.rowLast]}
            onPress={() => { picker.onPick(o); tap(); setPicker(null); }}>
            <Text style={[s.rowLabel, { flex: 1 }]}>{picker.title === "Time" ? timeLabel(o) : o}</Text>
            {picker.value === o && <Ionicons name="checkmark" size={20} color={C.brand} />}
          </Pressable>)}
        </ScrollView>
      </View>}
    </Modal>
  </View>;
}

/* ---------- building blocks ---------- */
function Group({ children }: { children: React.ReactNode }) { return <View style={s.group}>{children}</View>; }
function Section({ title, action, onAction, children }: { title: string; action?: string; onAction?: () => void; children: React.ReactNode }) {
  return <View style={{ marginTop: 20 }}>
    <View style={s.sectionHead}>
      <Text style={s.groupHeaderInline}>{title}</Text>
      {action && <Pressable onPress={onAction} hitSlop={8}><Text style={s.navLinkSmall}>{action}</Text></Pressable>}
    </View>
    {children}
  </View>;
}
function Row({ icon, label, value, right, onPress, chevron, last, disabled }: {
  icon?: IconName; label: string; value?: string; right?: React.ReactNode; onPress?: () => void; chevron?: boolean; last?: boolean; disabled?: boolean;
}) {
  return <Pressable onPress={onPress} disabled={!onPress || disabled} style={({ pressed }) => [s.row, last && s.rowLast, pressed && onPress && { backgroundColor: C.fill }]}>
    {icon && <Ionicons name={icon} size={21} color={C.brand} />}
    <Text style={[s.rowLabel, { flex: 1 }, disabled && { color: C.faint }]}>{label}</Text>
    {value !== undefined && <Text style={s.rowValue} numberOfLines={1}>{value}</Text>}
    {right}
    {chevron && <Ionicons name="chevron-forward" size={17} color={C.faint} />}
  </Pressable>;
}
function Button({ label, onPress, loading, disabled, kind = "primary", style }: {
  label: string; onPress: () => void; loading?: boolean; disabled?: boolean; kind?: "primary" | "secondary"; style?: object;
}) {
  const primary = kind === "primary";
  return <Pressable onPress={onPress} disabled={loading || disabled}
    style={({ pressed }) => [s.btn, primary ? s.btnPrimary : s.btnSecondary, (pressed || loading) && { opacity: 0.75 }, disabled && { opacity: 0.4 }, style]}>
    {loading && <ActivityIndicator color={primary ? "#fff" : C.brand} style={{ marginRight: 8 }} />}
    <Text style={[s.btnText, !primary && { color: C.brand }]}>{label}</Text>
  </Pressable>;
}
function Stepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return <View style={s.stepper}>
    <Pressable style={s.stepBtn} onPress={() => { onChange(Math.max(1, value - 1)); tap(); }} accessibilityLabel="Fewer servings" hitSlop={6}>
      <Ionicons name="remove" size={18} color={value <= 1 ? C.faint : C.text} /></Pressable>
    <View style={s.stepDivider} />
    <Text style={s.stepValue}>{value}</Text>
    <View style={s.stepDivider} />
    <Pressable style={s.stepBtn} onPress={() => { onChange(Math.min(12, value + 1)); tap(); }} accessibilityLabel="More servings" hitSlop={6}>
      <Ionicons name="add" size={18} color={value >= 12 ? C.faint : C.text} /></Pressable>
  </View>;
}
function RecipeRow({ r, onPress, onLongPress, last }: { r: Recipe; onPress: () => void; onLongPress?: () => void; last?: boolean }) {
  return <Pressable onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [s.row, last && s.rowLast, pressed && { backgroundColor: C.fill }]}>
    <View style={{ flex: 1 }}>
      <Text style={s.rowTitle} numberOfLines={1}>{r.title}</Text>
      <Text style={s.rowSub}>{[r.cuisine !== "Any" ? r.cuisine : "", `${totalMinutes(r)} min`, `${r.nutrition.calories} kcal`].filter(Boolean).join(" · ")}</Text>
    </View>
    <Ionicons name="chevron-forward" size={17} color={C.faint} />
  </Pressable>;
}
function Empty({ icon, title, text, action, onAction }: { icon: IconName; title: string; text: string; action?: string; onAction?: () => void }) {
  return <View style={s.empty}>
    <Ionicons name={icon} size={44} color={C.faint} />
    <Text style={s.emptyTitle}>{title}</Text>
    <Text style={s.emptyText}>{text}</Text>
    {action && onAction && <Pressable onPress={onAction} style={{ marginTop: 14 }}><Text style={s.navLink}>{action}</Text></Pressable>}
  </View>;
}
function Credit() {
  return <Text style={s.credit}>Developed by Devqora and team</Text>;
}

function RecipeView(p: {
  recipe: Recipe; loading: boolean; speaking: boolean; have: string[];
  onShop: () => void; onAnother: () => void; onCook: () => void; onSpeak: () => void;
}) {
  const { recipe } = p;
  const [section, setSection] = useState("Ingredients");
  const [ticked, setTicked] = useState<number[]>([]);
  useEffect(() => { setSection("Ingredients"); setTicked([]); }, [recipe.id]);
  const n = recipe.nutrition;
  const haveSet = new Set(p.have);
  const facts: [string, string][] = [
    ["Time", `${totalMinutes(recipe)} min`], ["Serves", String(recipe.servings)], ["Level", recipe.difficulty], ["Calories", String(n.calories)],
  ];

  return <View>
    <Text style={s.eyebrow}>{[recipe.cuisine !== "Any" ? recipe.cuisine : "", recipe.mealType].filter(Boolean).join(" · ")}</Text>
    <Text style={s.recipeTitle}>{recipe.title}</Text>
    {!!recipe.description && <Text style={s.lead}>{recipe.description}</Text>}

    <View style={s.facts}>
      {facts.map(([k, v], i) => <View key={k} style={[s.fact, i > 0 && s.factDivider]}>
        <Text style={s.factValue}>{v}</Text><Text style={s.factLabel}>{k}</Text>
      </View>)}
    </View>

    <Button style={{ marginTop: 20 }} label="Start cooking" onPress={p.onCook} />
    <View style={s.inlineActions}>
      <Pressable onPress={p.onShop} style={s.inlineBtn}><Ionicons name="cart-outline" size={18} color={C.brand} /><Text style={s.navLink}>Add to shopping list</Text></Pressable>
      <Pressable onPress={p.onAnother} disabled={p.loading} style={s.inlineBtn}>
        {p.loading ? <ActivityIndicator size="small" color={C.brand} /> : <Ionicons name="refresh" size={17} color={C.brand} />}
        <Text style={s.navLink}>{p.loading ? "Finding…" : "Something else"}</Text>
      </Pressable>
    </View>

    <View style={s.segment}>
      {["Ingredients", "Method", "Nutrition"].map(v => <Pressable key={v} onPress={() => { setSection(v); tap(); }} style={[s.segItem, section === v && s.segActive]} accessibilityState={{ selected: section === v }}>
        <Text style={[s.segText, section === v && s.segTextActive]}>{v}</Text>
      </Pressable>)}
    </View>

    {section === "Ingredients" && <>
      <Group>{recipe.ingredients.map((x, i) => {
        const done = ticked.includes(i);
        const owned = haveSet.has(x.name.trim().toLowerCase());
        return <Pressable key={i} style={[s.row, i === recipe.ingredients.length - 1 && s.rowLast]} onPress={() => setTicked(done ? ticked.filter(t => t !== i) : [...ticked, i])}>
          <Ionicons name={done ? "checkmark-circle" : "ellipse-outline"} size={22} color={done ? C.brand : C.faint} />
          <View style={{ flex: 1 }}>
            <Text style={[s.rowLabel, done && s.done]}><Text style={s.qty}>{x.quantity} </Text>{x.name}</Text>
          </View>
          {owned && <Text style={s.haveText}>In your list</Text>}
        </Pressable>;
      })}</Group>
      <Text style={s.footnote}>Tick items off as you gather them.</Text>
    </>}

    {section === "Method" && <>
      <View style={s.sectionHead}>
        <Text style={s.groupHeaderInline}>{recipe.steps.length} steps</Text>
        <Pressable onPress={p.onSpeak} hitSlop={8} style={s.inlineBtn}>
          <Ionicons name={p.speaking ? "stop-circle-outline" : "volume-medium-outline"} size={18} color={C.brand} />
          <Text style={s.navLinkSmall}>{p.speaking ? "Stop" : "Read aloud"}</Text>
        </Pressable>
      </View>
      <Group>{recipe.steps.map((x, i) => <View key={i} style={[s.stepRow, i === recipe.steps.length - 1 && s.rowLast]}>
        <Text style={s.stepLabel}>Step {i + 1}</Text>
        <Text style={s.stepText}>{x}</Text>
      </View>)}</Group>
    </>}

    {section === "Nutrition" && <>
      <Group>
        <Row label="Calories" value={`${n.calories} kcal`} />
        <Row label="Protein" value={`${n.proteinGrams} g`} />
        <Row label="Carbohydrates" value={`${n.carbsGrams} g`} />
        <Row label="Fat" value={`${n.fatGrams} g`} last />
      </Group>
      <Text style={s.footnote}>Per serving. Estimated by AI, not lab-measured.</Text>
    </>}

    {recipe.tips.length > 0 && <>
      <Text style={s.groupHeader}>Tips</Text>
      <Group>{recipe.tips.map((t, i) => <View key={i} style={[s.stepRow, i === recipe.tips.length - 1 && s.rowLast]}><Text style={s.stepText}>{t}</Text></View>)}</Group>
    </>}
    {!!recipe.allergenNotes && <View style={[s.notice, { marginTop: 20 }]}>
      <Ionicons name="alert-circle-outline" size={18} color={C.warnText} />
      <Text style={s.noticeText}>{recipe.allergenNotes}</Text>
    </View>}
  </View>;
}

const hair = StyleSheet.hairlineWidth;
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: SP, paddingTop: Platform.OS === "android" ? 48 : 64, paddingBottom: 40 },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  largeTitle: { fontSize: 34, fontWeight: "700", color: C.text, letterSpacing: -0.5 },
  headerActions: { flexDirection: "row", gap: 20, alignItems: "center" },
  lead: { fontSize: 16, lineHeight: 23, color: C.sub, marginTop: 6 },
  eyebrow: { fontSize: 13, fontWeight: "600", color: C.brand, marginTop: 4 },
  recipeTitle: { fontSize: 26, lineHeight: 31, fontWeight: "700", color: C.text, marginTop: 4, letterSpacing: -0.3 },

  notice: { flexDirection: "row", gap: 8, alignItems: "flex-start", backgroundColor: C.warnBg, borderRadius: 10, padding: 12, marginTop: 12 },
  noticeText: { color: C.warnText, fontSize: 14, lineHeight: 19, flex: 1 },

  group: { backgroundColor: C.card, borderRadius: 12, overflow: "hidden", borderWidth: hair, borderColor: C.line },
  groupHeader: { fontSize: 13, fontWeight: "600", color: C.sub, marginTop: 28, marginBottom: 8, marginLeft: 4 },
  groupHeaderInline: { fontSize: 13, fontWeight: "600", color: C.sub },
  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8, marginHorizontal: 4, marginTop: 4 },
  footnote: { fontSize: 13, lineHeight: 18, color: C.sub, marginTop: 8, marginHorizontal: 4 },

  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 50, paddingHorizontal: SP, paddingVertical: 11, borderBottomWidth: hair, borderBottomColor: C.line },
  rowLast: { borderBottomWidth: 0 },
  rowPad: { padding: SP },
  rowLabel: { fontSize: 16, color: C.text },
  rowTitle: { fontSize: 16, fontWeight: "600", color: C.text },
  rowValue: { fontSize: 16, color: C.sub, maxWidth: "55%" },
  rowSub: { fontSize: 13.5, color: C.sub, marginTop: 2 },
  rowInput: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 50, paddingLeft: SP, borderBottomWidth: hair, borderBottomColor: C.line },
  rowField: { flex: 1, fontSize: 16, color: C.text, textAlign: "right", paddingRight: SP, paddingVertical: 12 },
  done: { color: C.faint, textDecorationLine: "line-through" },

  inputWrap: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: C.card, borderRadius: 12, borderWidth: hair, borderColor: C.line, paddingHorizontal: 14 },
  searchWrap: { backgroundColor: C.fill, borderWidth: 0, marginTop: 8, marginBottom: 16 },
  inputBare: { flex: 1, fontSize: 16, color: C.text, paddingVertical: 13 },
  tokens: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  token: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: C.card, borderWidth: hair, borderColor: C.line, borderRadius: 8, paddingLeft: 11, paddingRight: 8, paddingVertical: 7 },
  tokenText: { fontSize: 15, color: C.text },
  suggest: { fontSize: 14, lineHeight: 21, marginTop: 12, marginHorizontal: 4 },
  suggestLink: { color: C.brand, fontWeight: "500" },

  navLink: { fontSize: 16, color: C.brand, fontWeight: "500" },
  navLinkSmall: { fontSize: 14, color: C.brand, fontWeight: "500" },
  inlineActions: { flexDirection: "row", flexWrap: "wrap", gap: 22, marginTop: 14, marginHorizontal: 4 },
  inlineBtn: { flexDirection: "row", alignItems: "center", gap: 6 },

  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", borderRadius: 12, minHeight: 50, paddingHorizontal: 18 },
  btnPrimary: { backgroundColor: C.brand },
  btnSecondary: { backgroundColor: C.brandSoft },
  btnText: { color: "#fff", fontSize: 17, fontWeight: "600" },

  stepper: { flexDirection: "row", alignItems: "center", backgroundColor: C.fill, borderRadius: 8 },
  stepBtn: { width: 40, height: 32, alignItems: "center", justifyContent: "center" },
  stepDivider: { width: hair, height: 18, backgroundColor: C.faint },
  stepValue: { fontSize: 16, fontWeight: "600", color: C.text, minWidth: 34, textAlign: "center" },

  segment: { flexDirection: "row", backgroundColor: C.fill, borderRadius: 9, padding: 2, marginTop: 24, marginBottom: 14 },
  segItem: { flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: 7 },
  segActive: { backgroundColor: C.card, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segText: { fontSize: 14, color: C.sub, fontWeight: "500" }, segTextActive: { color: C.text, fontWeight: "600" },

  facts: { flexDirection: "row", backgroundColor: C.card, borderRadius: 12, borderWidth: hair, borderColor: C.line, marginTop: 18, paddingVertical: 12 },
  fact: { flex: 1, alignItems: "center", paddingHorizontal: 4 },
  factDivider: { borderLeftWidth: hair, borderLeftColor: C.line },
  factValue: { fontSize: 16, fontWeight: "600", color: C.text },
  factLabel: { fontSize: 12, color: C.sub, marginTop: 2 },
  qty: { fontWeight: "600" },
  haveText: { fontSize: 12.5, color: C.ok },
  stepRow: { paddingHorizontal: SP, paddingVertical: 14, borderBottomWidth: hair, borderBottomColor: C.line },
  stepLabel: { fontSize: 13, fontWeight: "600", color: C.brand, marginBottom: 4 },
  stepText: { fontSize: 16, lineHeight: 24, color: C.text },

  loadingBox: { alignItems: "center", paddingVertical: 80, gap: 14 },
  loadingText: { fontSize: 15, color: C.sub, textAlign: "center" },
  empty: { alignItems: "center", paddingVertical: 70, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 20, fontWeight: "600", color: C.text, marginTop: 14 },
  emptyText: { fontSize: 15, lineHeight: 21, color: C.sub, marginTop: 6, textAlign: "center" },

  profileRow: { flexDirection: "row", alignItems: "center", gap: 14, padding: SP },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.brandSoft, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 22, fontWeight: "600", color: C.brand },
  profileName: { fontSize: 20, fontWeight: "600", color: C.text, padding: 0 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 },
  fieldLabel: { fontSize: 16, color: C.text, width: 104 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  credit: { textAlign: "center", fontSize: 13, color: C.faint, marginTop: 36 },

  tabBar: { flexDirection: "row", backgroundColor: C.card, borderTopWidth: hair, borderTopColor: C.line, paddingBottom: Platform.OS === "ios" ? 26 : 8, paddingTop: 7 },
  tabItem: { flex: 1, alignItems: "center", gap: 2 },
  tabLabel: { fontSize: 11, color: C.faint, fontWeight: "500" },
  tabDot: { position: "absolute", top: 0, right: -3, width: 7, height: 7, borderRadius: 4, backgroundColor: C.brand },

  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.3)" },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 14, borderTopRightRadius: 14, paddingHorizontal: SP, paddingBottom: Platform.OS === "ios" ? 34 : 20 },
  grabber: { alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: "#D3D1CB", marginTop: 6 },
  sheetHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 14 },
  sheetTitle: { fontSize: 17, fontWeight: "600", color: C.text },

  cookRoot: { flex: 1, backgroundColor: C.card },
  cookBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: SP, paddingTop: Platform.OS === "android" ? 48 : 60, paddingBottom: 12 },
  cookCounter: { fontSize: 15, fontWeight: "600", color: C.text },
  progressTrack: { height: 3, backgroundColor: C.fill }, progressFill: { height: 3, backgroundColor: C.brand },
  cookRecipe: { fontSize: 14, color: C.sub, marginBottom: 16 },
  cookStep: { fontSize: 24, lineHeight: 35, color: C.text },
  cookFooter: { flexDirection: "row", gap: 12, padding: SP, paddingBottom: Platform.OS === "ios" ? 34 : 20, borderTopWidth: hair, borderTopColor: C.line },
});
