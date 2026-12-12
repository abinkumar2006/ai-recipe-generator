import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ScrollViewInstance } from "react-native";
import {
  ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Platform, ScrollView, Share,
  StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import * as Speech from "expo-speech";

const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL || "https://ai-recipe-generator-ig3r.onrender.com";
const REQUEST_TIMEOUT_MS = 90_000;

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

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const totalMinutes = (r: Recipe) => (Number(r.prepMinutes) || 0) + (Number(r.cookMinutes) || 0);
const cleanUrl = (u: string) => u.trim().replace(/\/+$/, "");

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
    "", "Made with AI Recipe Generator. Nutrition is an estimate; check allergens.",
  ].join("\n");
}

export default function App() {
  const [tab, setTab] = useState<Tab>("Home");
  const [api, setApi] = useState<ApiState>("checking");
  const [serverUrl, setServerUrl] = useState(DEFAULT_API_URL);
  const [serverDraft, setServerDraft] = useState(DEFAULT_API_URL);
  const [appToken, setAppToken] = useState("");
  const [ingredients, setIngredients] = useState("tomato, onion, rice");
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
      if (e instanceof TypeError) throw new Error(`Can't reach the server at ${serverUrl}. Check Profile > Server settings.`);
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
        if (v.url) { setServerUrl(v.url); setServerDraft(v.url); }
        if (v.token) setAppToken(v.token);
      }
    } catch { /* first launch or corrupt storage: keep defaults */ }
  }

  const store = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => {});
  function persistSaved(next: Recipe[]) { setSaved(next); store(KEYS.saved, next); }
  function persistShopping(next: ShopItem[]) { setShopping(next); store(KEYS.shopping, next); }

  async function generate(different = false) {
    const list = ingredients.split(/[,\n]/).map(x => x.trim()).filter(Boolean);
    if (!list.length) { Alert.alert("Add ingredients", "Enter at least one ingredient."); return; }
    setLoading(true); Speech.stop(); setSpeaking(false);
    try {
      const data = await api_fetch("/api/recipes/generate", {
        ingredients: list.slice(0, 30),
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
      Alert.alert("Recipe generation failed", e.message || "Check your connection and server settings.");
    } finally { setLoading(false); }
  }

  async function detectIngredients(source: "camera" | "library") {
    const permission = source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", source === "camera" ? "Allow camera access to photograph your ingredients." : "Allow photo access to pick an ingredient photo.");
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
      const found: string[] = data.ingredients || [];
      if (!found.length) { Alert.alert("No ingredients found", "Try a closer, brighter photo."); return; }
      const existing = ingredients.split(",").map(x => x.trim()).filter(Boolean);
      const merged = Array.from(new Set([...existing, ...found].map(x => x.toLowerCase())));
      const unsure = (data.uncertainItems || []).length ? `\n\nNot sure about: ${data.uncertainItems.join(", ")}` : "";
      Alert.alert("Ingredients detected", `${found.join(", ")}${unsure}`, [
        { text: "Replace list", onPress: () => setIngredients(found.join(", ")) },
        { text: "Add to list", onPress: () => setIngredients(merged.join(", ")), style: "default" },
      ]);
    } catch (e: any) { Alert.alert("Image scan failed", e.message); } finally { setDetecting(false); }
  }

  const isSaved = !!recipe && saved.some(x => x.id === recipe.id || x.title === recipe.title);
  function toggleSave() {
    if (!recipe) return;
    persistSaved(isSaved
      ? saved.filter(x => x.id !== recipe.id && x.title !== recipe.title)
      : [{ ...recipe, savedAt: Date.now() }, ...saved]);
  }
  function deleteSaved(r: Recipe) {
    Alert.alert("Remove recipe?", r.title, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => persistSaved(saved.filter(x => x.id !== r.id)) },
    ]);
  }

  function addToShopping(item: Recipe) {
    const have = new Set(ingredients.split(",").map(x => x.trim().toLowerCase()).filter(Boolean));
    const fresh = item.ingredients
      .filter(x => !have.has(x.name.trim().toLowerCase()))
      .map(x => `${x.quantity} ${x.name}`.trim())
      .filter(text => !shopping.some(s => s.text.toLowerCase() === text.toLowerCase()));
    persistShopping([...shopping, ...fresh.map(text => ({ text, done: false }))]);
    Alert.alert("Shopping list updated", fresh.length
      ? `${fresh.length} item(s) added. Ingredients you already have were skipped.`
      : "You already have everything, or it's on your list.");
  }

  async function shareText(title: string, message: string) {
    try { await Share.share({ title, message }); } catch { /* user cancelled */ }
  }

  function speak(text: string, onDone?: () => void) {
    Speech.stop();
    setSpeaking(true);
    Speech.speak(text, { rate: 0.9, onDone: () => { setSpeaking(false); onDone?.(); }, onStopped: () => setSpeaking(false), onError: () => setSpeaking(false) });
  }

  function saveProfile() {
    store(KEYS.prefs, { name: profileName, diet, avoid, cuisine, servings });
    Alert.alert("Saved", "Your preferences are saved on this device and used for new recipes.");
  }
  function saveServer() {
    const url = cleanUrl(serverDraft);
    if (!/^https?:\/\/.+/i.test(url)) { Alert.alert("Invalid address", "Use a full address such as https://your-api.onrender.com"); return; }
    setServerUrl(url); store(KEYS.server, { url, token: appToken });
    Alert.alert("Server saved", "Checking the connection…");
  }

  const filteredSaved = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? saved.filter(r => `${r.title} ${r.cuisine} ${r.ingredients.map(i => i.name).join(" ")}`.toLowerCase().includes(q)) : saved;
  }, [saved, search]);
  const pillColor = api === "connected" ? "#174B36" : api === "checking" ? "#2A3A31" : "#4B3820";
  const pillText = { connected: "AI ONLINE", "missing-key": "ADD API KEY", checking: "CONNECTING", offline: "OFFLINE" }[api];

  if (recipe && cookStep !== null) {
    const step = recipe.steps[cookStep];
    const last = cookStep === recipe.steps.length - 1;
    return <View style={[s.root, s.cookRoot]}>
      <StatusBar barStyle="light-content" />
      <Text style={s.kicker}>COOKING MODE · STEP {cookStep + 1} OF {recipe.steps.length}</Text>
      <Text style={s.cookTitle}>{recipe.title}</Text>
      <View style={s.progressTrack}><View style={[s.progressFill, { width: `${((cookStep + 1) / recipe.steps.length) * 100}%` }]} /></View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 24 }}><Text style={s.cookStep}>{step}</Text></ScrollView>
      <TouchableOpacity style={s.outlineBtn} onPress={() => speaking ? (Speech.stop(), setSpeaking(false)) : speak(step)}>
        <Text style={s.outlineText}>{speaking ? "■  Stop reading" : "▶  Read this step aloud"}</Text>
      </TouchableOpacity>
      <View style={s.actionRow}>
        <TouchableOpacity style={s.outlineHalf} disabled={cookStep === 0} onPress={() => { Speech.stop(); setCookStep(cookStep - 1); }}>
          <Text style={[s.outlineText, cookStep === 0 && { opacity: 0.4 }]}>‹ Back</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.primaryBtnHalf} onPress={() => { Speech.stop(); last ? setCookStep(null) : setCookStep(cookStep + 1); }}>
          <Text style={s.primaryText}>{last ? "✓ Done" : "Next ›"}</Text>
        </TouchableOpacity>
      </View>
      <TouchableOpacity onPress={() => { Speech.stop(); setCookStep(null); }} style={{ alignItems: "center", padding: 14 }}>
        <Text style={s.muted}>Exit cooking mode</Text>
      </TouchableOpacity>
    </View>;
  }

  return <View style={s.root}>
    <StatusBar barStyle="light-content" />
    <View style={s.header}>
      <View><Text style={s.brand}>FRESHMIND  ✦</Text><Text style={s.headerTitle}>AI Recipe Generator</Text></View>
      <TouchableOpacity onPress={() => api === "connected" ? checkApi(serverUrl) : setTab("Profile")} style={[s.apiPill, { backgroundColor: pillColor }]}>
        <Text style={s.apiText}>{pillText}</Text>
      </TouchableOpacity>
    </View>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView ref={scrollRef} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {tab === "Home" && <>
          {api === "offline" && <TouchableOpacity style={s.warn} onPress={() => setTab("Profile")}>
            <Text style={s.warnText}>Can't reach the recipe server. Tap to set its address in Profile.</Text>
          </TouchableOpacity>}
          <Text style={s.kicker}>HI {profileName.toUpperCase()} · COOK SMARTER</Text>
          <Text style={s.hero}>What's in your{"\n"}kitchen today?</Text>
          <Text style={s.muted}>Tell us what you have. Let AI find your next favourite meal.</Text>
          <View style={s.card}>
            <View style={s.rowBetween}>
              <Text style={s.label}>YOUR INGREDIENTS</Text>
              {!!ingredients && <TouchableOpacity onPress={() => setIngredients("")}><Text style={s.link}>Clear</Text></TouchableOpacity>}
            </View>
            <TextInput style={s.input} multiline value={ingredients} onChangeText={setIngredients} placeholder="e.g. tomato, eggs, spinach" placeholderTextColor="#789184" />
            <View style={s.actionRow}>
              <TouchableOpacity style={s.outlineHalf} onPress={() => detectIngredients("camera")} disabled={detecting}>
                <Text style={s.outlineText}>{detecting ? "Scanning…" : "◉  Take photo"}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.outlineHalf} onPress={() => detectIngredients("library")} disabled={detecting}>
                <Text style={s.outlineText}>▧  From gallery</Text>
              </TouchableOpacity>
            </View>
            <Text style={s.label}>CUISINE</Text><Chips values={CUISINES} value={cuisine} onChange={setCuisine} />
            <Text style={s.label}>MEAL</Text><Chips values={MEALS} value={meal} onChange={setMeal} />
            <Text style={s.label}>DIET</Text><Chips values={DIETS} value={diet} onChange={setDiet} />
            <Text style={s.label}>DIFFICULTY</Text><Chips values={LEVELS} value={level} onChange={setLevel} />
            <Text style={s.label}>MAX TIME (MINUTES)</Text><Chips values={TIMES} value={maxTime} onChange={setMaxTime} />
            <Text style={s.label}>SERVINGS</Text><Stepper value={servings} onChange={setServings} />
            <Text style={s.label}>ALLERGIES / AVOID</Text>
            <TextInput style={s.smallInput} value={avoid} onChangeText={setAvoid} placeholder="e.g. peanuts, shellfish" placeholderTextColor="#789184" />
            <TouchableOpacity style={[s.primaryBtn, loading && { opacity: 0.7 }]} onPress={() => generate(false)} disabled={loading}>
              {loading ? <View style={s.rowCenter}><ActivityIndicator color="#102018" /><Text style={[s.primaryText, { marginLeft: 10 }]}>Cooking up ideas…</Text></View>
                : <Text style={s.primaryText}>✦  Generate my recipe</Text>}
            </TouchableOpacity>
          </View>
          {history.length > 0 && <>
            <Text style={[s.sectionTitle, { marginTop: 26 }]}>Recently generated</Text>
            {history.slice(0, 5).map(r => <RecipeRow key={r.id} r={r} onPress={() => { setRecipe(r); setTab("Create"); }} />)}
          </>}
          <Text style={[s.sectionTitle, { marginTop: 26 }]}>Your kitchen companion</Text>
          <View style={s.featureRow}><Feature title="AI powered" sub="Personalised ideas" /><Feature title="Less waste" sub="Use what you have" /></View>
          <Credit />
        </>}

        {tab === "Create" && <>{recipe
          ? <RecipeView recipe={recipe} saved={isSaved} loading={loading} speaking={speaking}
              onSave={toggleSave} onShop={() => addToShopping(recipe)}
              onShare={() => shareText(recipe.title, recipeAsText(recipe))}
              onAnother={() => generate(true)} onCook={() => setCookStep(0)}
              onSpeak={() => speaking ? (Speech.stop(), setSpeaking(false)) : speak(recipe.steps.map((x, i) => `Step ${i + 1}. ${x}`).join(" "))} />
          : <View style={s.card}><Text style={s.sectionTitle}>Create a recipe</Text><Text style={s.muted}>Enter ingredients on Home and tap Generate.</Text>
              <TouchableOpacity style={s.primaryBtn} onPress={() => setTab("Home")}><Text style={s.primaryText}>Go to ingredients</Text></TouchableOpacity></View>}
        </>}

        {tab === "Saved" && <>
          <Text style={s.hero}>Your saved{"\n"}recipes</Text>
          {saved.length > 0 && <TextInput style={[s.smallInput, { marginTop: 16 }]} value={search} onChangeText={setSearch} placeholder="Search by name, cuisine or ingredient" placeholderTextColor="#789184" />}
          {saved.length === 0 ? <Text style={s.muted}>Tap ♡ Save on any recipe and it will appear here, even offline.</Text>
            : filteredSaved.length === 0 ? <Text style={s.muted}>No saved recipe matches "{search}".</Text>
            : filteredSaved.map(r => <RecipeRow key={r.id} r={r} onPress={() => { setRecipe(r); setTab("Create"); }} onLongPress={() => deleteSaved(r)} />)}
          {saved.length > 0 && <Text style={[s.muted, { marginTop: 14 }]}>Long-press a recipe to remove it.</Text>}
        </>}

        {tab === "Profile" && <>
          <Text style={s.hero}>Your kitchen{"\n"}profile</Text>
          <View style={s.card}>
            <View style={s.rowBetween}>
              <Text style={s.sectionTitle}>Shopping list</Text>
              {shopping.length > 0 && <TouchableOpacity onPress={() => shareText("Shopping list", shopping.filter(x => !x.done).map(x => `• ${x.text}`).join("\n"))}><Text style={s.link}>Share</Text></TouchableOpacity>}
            </View>
            {shopping.length === 0 ? <Text style={s.muted}>Open a recipe and tap "+ Shopping list". Items you already listed as ingredients are skipped.</Text>
              : shopping.map((item, i) => <TouchableOpacity key={`${item.text}-${i}`} style={s.checkRow}
                  onPress={() => persistShopping(shopping.map((x, j) => j === i ? { ...x, done: !x.done } : x))}>
                  <Text style={[s.checkText, item.done && s.checkDone]}>{item.done ? "☑" : "○"}  {item.text}</Text>
                </TouchableOpacity>)}
            {shopping.length > 0 && <View style={s.actionRow}>
              <TouchableOpacity style={s.outlineHalf} onPress={() => persistShopping(shopping.filter(x => !x.done))}><Text style={s.outlineText}>Remove ticked</Text></TouchableOpacity>
              <TouchableOpacity style={s.outlineHalf} onPress={() => Alert.alert("Clear the whole list?", "", [{ text: "Cancel", style: "cancel" }, { text: "Clear", style: "destructive", onPress: () => persistShopping([]) }])}><Text style={s.outlineText}>Clear all</Text></TouchableOpacity>
            </View>}
          </View>
          <View style={s.card}>
            <Text style={s.sectionTitle}>Preferences</Text>
            <Text style={s.label}>DISPLAY NAME</Text><TextInput style={s.smallInput} value={profileName} onChangeText={setProfileName} />
            <Text style={s.label}>DEFAULT DIET</Text><Chips values={DIETS} value={diet} onChange={setDiet} />
            <Text style={s.label}>DEFAULT CUISINE</Text><Chips values={CUISINES} value={cuisine} onChange={setCuisine} />
            <Text style={s.label}>DEFAULT SERVINGS</Text><Stepper value={servings} onChange={setServings} />
            <Text style={s.label}>ALWAYS AVOID</Text>
            <TextInput style={s.smallInput} value={avoid} onChangeText={setAvoid} placeholder="e.g. peanuts, shellfish" placeholderTextColor="#789184" />
            <TouchableOpacity style={s.primaryBtn} onPress={saveProfile}><Text style={s.primaryText}>Save preferences</Text></TouchableOpacity>
          </View>
          <View style={s.card}>
            <Text style={s.sectionTitle}>Server settings</Text>
            <Text style={s.muted}>The app talks to your recipe backend. Status: {pillText}</Text>
            <Text style={s.label}>SERVER ADDRESS</Text>
            <TextInput style={s.smallInput} value={serverDraft} onChangeText={setServerDraft} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://your-api.onrender.com" placeholderTextColor="#789184" />
            <Text style={s.label}>APP TOKEN (OPTIONAL)</Text>
            <TextInput style={s.smallInput} value={appToken} onChangeText={setAppToken} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="Only if the server sets APP_API_TOKEN" placeholderTextColor="#789184" />
            <View style={s.actionRow}>
              <TouchableOpacity style={s.primaryBtnHalf} onPress={saveServer}><Text style={s.primaryText}>Save & test</Text></TouchableOpacity>
              <TouchableOpacity style={s.outlineHalf} onPress={() => checkApi(serverUrl)}><Text style={s.outlineText}>Retry</Text></TouchableOpacity>
            </View>
            <Text style={s.muted}>Default: the hosted server. Local testing: http://10.0.2.2:4000 (emulator) or http://YOUR-PC-IP:4000 (same Wi-Fi). The free server can take ~50 s to wake up.</Text>
          </View>
          <Text style={s.muted}>Nutrition values are estimates. Always verify ingredients, allergens and food safety.</Text>
          <Credit />
        </>}
      </ScrollView>
    </KeyboardAvoidingView>
    <View style={s.nav}>{(["Home", "Create", "Saved", "Profile"] as Tab[]).map((t, i) =>
      <TouchableOpacity key={t} onPress={() => setTab(t)} style={s.navItem} accessibilityRole="tab" accessibilityState={{ selected: tab === t }}>
        <Text style={[s.navIcon, tab === t && s.navActive]}>{["⌂", "✦", "♡", "☻"][i]}</Text>
        <Text style={[s.navLabel, tab === t && s.navActive]}>{t === "Saved" && saved.length ? `Saved (${saved.length})` : t}</Text>
      </TouchableOpacity>)}
    </View>
  </View>;
}

function Chips({ values, value, onChange }: { values: string[]; value: string; onChange: (v: string) => void }) {
  return <View style={s.chips}>{values.map(v =>
    <TouchableOpacity key={v} onPress={() => onChange(v)} style={[s.chip, value === v && s.chipActive]} accessibilityState={{ selected: value === v }}>
      <Text style={[s.chipText, value === v && s.chipTextActive]}>{v}</Text>
    </TouchableOpacity>)}</View>;
}
function Stepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return <View style={s.stepper}>
    <TouchableOpacity style={s.stepBtn} onPress={() => onChange(Math.max(1, value - 1))} accessibilityLabel="Fewer servings"><Text style={s.stepBtnText}>−</Text></TouchableOpacity>
    <Text style={s.stepValue}>{value}</Text>
    <TouchableOpacity style={s.stepBtn} onPress={() => onChange(Math.min(12, value + 1))} accessibilityLabel="More servings"><Text style={s.stepBtnText}>+</Text></TouchableOpacity>
  </View>;
}
function RecipeRow({ r, onPress, onLongPress }: { r: Recipe; onPress: () => void; onLongPress?: () => void }) {
  return <TouchableOpacity style={s.savedCard} onPress={onPress} onLongPress={onLongPress}>
    <Text style={s.savedTitle}>{r.title}</Text>
    <Text style={s.muted}>{r.cuisine} · {totalMinutes(r)} min · {r.difficulty} · {r.nutrition.calories} kcal</Text>
  </TouchableOpacity>;
}
function Credit() {
  return <View style={s.credit}><Text style={s.creditText}>Developed by <Text style={s.creditBrand}>Devqora</Text> and team</Text><Text style={s.creditSub}>AI Recipe Generator · v1.2.0</Text></View>;
}
function Feature({ title, sub }: { title: string; sub: string }) {
  return <View style={s.feature}><Text style={s.featureTitle}>{title}</Text><Text style={s.muted}>{sub}</Text></View>;
}
function RecipeView(p: {
  recipe: Recipe; saved: boolean; loading: boolean; speaking: boolean;
  onSave: () => void; onShop: () => void; onShare: () => void; onAnother: () => void; onCook: () => void; onSpeak: () => void;
}) {
  const { recipe } = p;
  return <View>
    <Text style={s.kicker}>{recipe.cuisine.toUpperCase()}{recipe.mealType ? ` · ${recipe.mealType.toUpperCase()}` : ""} · {recipe.difficulty.toUpperCase()}</Text>
    <Text style={s.hero}>{recipe.title}</Text>
    <Text style={s.muted}>{recipe.description}</Text>
    <View style={s.stats}><Stat value={`${recipe.prepMinutes}m`} label="PREP" /><Stat value={`${recipe.cookMinutes}m`} label="COOK" /><Stat value={`${recipe.servings}`} label="SERVES" /></View>
    <View style={s.actionRow}>
      <TouchableOpacity style={s.primaryBtnHalf} onPress={p.onSave}><Text style={s.primaryText}>{p.saved ? "♥ Saved" : "♡ Save"}</Text></TouchableOpacity>
      <TouchableOpacity style={s.outlineHalf} onPress={p.onShop}><Text style={s.outlineText}>＋ Shopping list</Text></TouchableOpacity>
    </View>
    <View style={s.actionRow}>
      <TouchableOpacity style={s.outlineHalf} onPress={p.onShare}><Text style={s.outlineText}>↗ Share</Text></TouchableOpacity>
      <TouchableOpacity style={s.outlineHalf} onPress={p.onAnother} disabled={p.loading}>
        {p.loading ? <ActivityIndicator color="#BCEBC9" /> : <Text style={s.outlineText}>↻ Try another</Text>}
      </TouchableOpacity>
    </View>
    <View style={s.card}><Text style={s.sectionTitle}>Ingredients</Text>{recipe.ingredients.map((x, i) => <Text key={i} style={s.listText}>•  {x.quantity} {x.name}</Text>)}</View>
    <View style={s.card}>
      <Text style={s.sectionTitle}>Cooking steps</Text>
      {recipe.steps.map((x, i) => <View key={i} style={s.step}><Text style={s.stepNum}>{i + 1}</Text><Text style={s.stepText}>{x}</Text></View>)}
      {recipe.steps.length > 0 && <TouchableOpacity style={s.primaryBtn} onPress={p.onCook}><Text style={s.primaryText}>▶  Start step-by-step cooking mode</Text></TouchableOpacity>}
      <TouchableOpacity style={s.outlineBtn} onPress={p.onSpeak}><Text style={s.outlineText}>{p.speaking ? "■  Stop voice" : "🔊  Read all steps aloud"}</Text></TouchableOpacity>
    </View>
    <View style={s.card}>
      <Text style={s.sectionTitle}>Estimated nutrition · per serving</Text>
      <View style={s.nutrition}><Stat value={`${recipe.nutrition.calories}`} label="KCAL" /><Stat value={`${recipe.nutrition.proteinGrams}g`} label="PROTEIN" /><Stat value={`${recipe.nutrition.carbsGrams}g`} label="CARBS" /><Stat value={`${recipe.nutrition.fatGrams}g`} label="FAT" /></View>
    </View>
    {(recipe.tips.length > 0 || !!recipe.allergenNotes) && <View style={s.card}>
      {recipe.tips.length > 0 && <><Text style={s.sectionTitle}>Chef tips</Text>{recipe.tips.map((t, i) => <Text key={i} style={s.listText}>•  {t}</Text>)}</>}
      {!!recipe.allergenNotes && <><Text style={s.label}>ALLERGEN NOTES</Text><Text style={s.muted}>{recipe.allergenNotes}</Text></>}
    </View>}
  </View>;
}
function Stat({ value, label }: { value: string; label: string }) {
  return <View style={s.stat}><Text style={s.statValue}>{value}</Text><Text style={s.statLabel}>{label}</Text></View>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#101A16" },
  header: { paddingTop: Platform.OS === "android" ? 44 : 58, paddingHorizontal: 22, paddingBottom: 15, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 1, borderBottomColor: "#263B30" },
  brand: { color: "#8DD6A6", fontSize: 10, fontWeight: "900", letterSpacing: 2 }, headerTitle: { color: "#F4FFF7", fontSize: 18, fontWeight: "800", marginTop: 3 },
  apiPill: { paddingHorizontal: 9, paddingVertical: 6, borderRadius: 20 }, apiText: { color: "#D9FBE4", fontSize: 9, fontWeight: "900" },
  content: { padding: 20, paddingBottom: 30 },
  kicker: { color: "#8DD6A6", fontSize: 10, fontWeight: "900", letterSpacing: 2, marginTop: 12 },
  hero: { color: "#F4FFF7", fontSize: 34, lineHeight: 40, fontWeight: "900", marginTop: 10 },
  muted: { color: "#A9BDB0", fontSize: 13, lineHeight: 20, marginTop: 8 },
  link: { color: "#A5E8B8", fontSize: 12, fontWeight: "800" },
  warn: { backgroundColor: "#4B3820", borderRadius: 12, padding: 12, marginTop: 6 }, warnText: { color: "#FFE3B8", fontSize: 12, fontWeight: "700" },
  card: { backgroundColor: "#1B2A23", borderColor: "#314B3C", borderWidth: 1, borderRadius: 18, padding: 17, marginTop: 20 },
  label: { color: "#91B7A0", fontSize: 10, fontWeight: "900", letterSpacing: 1.4, marginTop: 17, marginBottom: 9 },
  input: { backgroundColor: "#111E17", borderRadius: 12, minHeight: 76, padding: 13, color: "#F4FFF7", textAlignVertical: "top", fontSize: 15 },
  smallInput: { backgroundColor: "#111E17", borderRadius: 11, padding: 12, color: "#F4FFF7", fontSize: 14 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, rowCenter: { flexDirection: "row", alignItems: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { borderWidth: 1, borderColor: "#45624F", borderRadius: 20, paddingHorizontal: 12, paddingVertical: 8 },
  chipActive: { backgroundColor: "#A5E8B8", borderColor: "#A5E8B8" }, chipText: { color: "#C5D8CC", fontSize: 11, fontWeight: "700" }, chipTextActive: { color: "#102018" },
  stepper: { flexDirection: "row", alignItems: "center", gap: 14 },
  stepBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: "#53745F", alignItems: "center", justifyContent: "center" },
  stepBtnText: { color: "#BCEBC9", fontSize: 20, fontWeight: "900" }, stepValue: { color: "#F4FFF7", fontSize: 20, fontWeight: "900", minWidth: 28, textAlign: "center" },
  primaryBtn: { backgroundColor: "#A5E8B8", borderRadius: 13, padding: 15, alignItems: "center", marginTop: 20 }, primaryText: { color: "#102018", fontWeight: "900", fontSize: 14 },
  outlineBtn: { borderWidth: 1, borderColor: "#53745F", borderRadius: 12, padding: 12, alignItems: "center", marginTop: 10 }, outlineText: { color: "#BCEBC9", fontSize: 12, fontWeight: "800" },
  sectionTitle: { color: "#F4FFF7", fontSize: 19, fontWeight: "900", marginBottom: 12 },
  featureRow: { flexDirection: "row", gap: 10, marginTop: 4 }, feature: { flex: 1, backgroundColor: "#1B2A23", padding: 15, borderRadius: 14 }, featureTitle: { color: "#EAF9EF", fontWeight: "800" },
  nav: { height: 68, backgroundColor: "#17251D", borderTopWidth: 1, borderTopColor: "#2B4134", flexDirection: "row", justifyContent: "space-around", alignItems: "center" },
  navItem: { alignItems: "center", flex: 1 }, navIcon: { color: "#789184", fontSize: 21 }, navLabel: { color: "#789184", fontSize: 10, marginTop: 2 }, navActive: { color: "#A5E8B8", fontWeight: "900" },
  stats: { flexDirection: "row", justifyContent: "space-around", backgroundColor: "#1B2A23", padding: 15, borderRadius: 15, marginTop: 20 },
  stat: { alignItems: "center", flex: 1 }, statValue: { color: "#F4FFF7", fontSize: 19, fontWeight: "900" }, statLabel: { color: "#8EAA99", fontSize: 9, fontWeight: "900", marginTop: 4 },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 12 },
  primaryBtnHalf: { flex: 1, backgroundColor: "#A5E8B8", padding: 13, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  outlineHalf: { flex: 1, borderColor: "#53745F", borderWidth: 1, padding: 13, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  listText: { color: "#D7E8DC", fontSize: 13, lineHeight: 22, marginBottom: 6 },
  step: { flexDirection: "row", gap: 12, marginBottom: 15 },
  stepNum: { backgroundColor: "#A5E8B8", color: "#102018", overflow: "hidden", borderRadius: 14, width: 27, height: 27, lineHeight: 27, textAlign: "center", fontWeight: "900" },
  stepText: { color: "#D7E8DC", fontSize: 13, lineHeight: 21, flex: 1 },
  nutrition: { flexDirection: "row", justifyContent: "space-between" },
  savedCard: { backgroundColor: "#1B2A23", padding: 16, borderRadius: 14, marginTop: 12 }, savedTitle: { color: "#F4FFF7", fontWeight: "900", fontSize: 16 },
  checkRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#304538" }, checkText: { color: "#D7E8DC", fontSize: 13 },
  checkDone: { color: "#6E8577", textDecorationLine: "line-through" },
  cookRoot: { paddingTop: Platform.OS === "android" ? 48 : 64, paddingHorizontal: 22, paddingBottom: 24 },
  cookTitle: { color: "#F4FFF7", fontSize: 20, fontWeight: "900", marginTop: 6 },
  progressTrack: { height: 6, backgroundColor: "#263B30", borderRadius: 3, marginTop: 14, overflow: "hidden" }, progressFill: { height: 6, backgroundColor: "#A5E8B8" },
  cookStep: { color: "#F4FFF7", fontSize: 26, lineHeight: 38, fontWeight: "700" },
  credit: { alignItems: "center", marginTop: 28, paddingTop: 16, borderTopWidth: 1, borderTopColor: "#263B30" },
  creditText: { color: "#A9BDB0", fontSize: 12 }, creditBrand: { color: "#A5E8B8", fontWeight: "900" }, creditSub: { color: "#6E8577", fontSize: 11, marginTop: 4 },
});
