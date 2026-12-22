import React, { useEffect, useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { canBuy, loadPlans, type Plan } from "./billing";
import type { translator } from "./i18n";
import { C, withFont } from "./theme";
import type { PurchaseResult, Subscription } from "./useSubscription";

const PACKAGE_NAME = "com.abinkumar.airecipegenerator";
/** Google Play's own page for changing or cancelling the subscription. */
export function manageSubscription(productId: string) {
  Linking.openURL(`https://play.google.com/store/account/subscriptions?sku=${encodeURIComponent(productId)}&package=${PACKAGE_NAME}`).catch(() => {});
}

type T = ReturnType<typeof translator>["t"];
function priceText(t: T, { price: p, unit, count: n }: Plan) {
  if (unit === "month") return n === 1 ? t("perMonth", { p }) : n === 12 ? t("perYear", { p }) : t("perMonths", { p, n });
  if (unit === "year") return n === 1 ? t("perYear", { p }) : t("perMonths", { p, n: n * 12 });
  return t("perWeek", { p });
}

export function PremiumSheet({ visible, onClose, sub, t, brandFont, privacyUrl, notify }: {
  visible: boolean; onClose: () => void; sub: Subscription; t: T; brandFont: boolean; privacyUrl: string;
  notify: (title: string, message?: string) => void;
}) {
  const s = brandFont ? sBrand : base;
  /** null while loading, [] when Google Play has nothing to sell. */
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState<"buy" | "restore" | null>(null);
  const plan = plans?.find(p => p.id === chosen);

  async function load() {
    setPlans(null);
    let found: Plan[] = [];
    try { found = await loadPlans(sub.productId); } catch (error) { console.warn("Couldn't load plans:", error); }
    setPlans(found); setChosen(found[0]?.id ?? "");
  }
  useEffect(() => { if (visible && canBuy) load(); }, [visible]);

  async function run(kind: "buy" | "restore", action: () => Promise<PurchaseResult>) {
    setBusy(kind);
    try {
      const result = await action();
      if (result === "cancelled") return;
      if (result === "none") { notify(t("premiumNotFound"), t("premiumNotFoundText")); return; }
      onClose();
      if (result === "active") notify(t("premiumThanks"), t("premiumThanksText"));
      else if (result === "pending") notify(t("premiumPending"), t("premiumPendingText"));
      else notify(t("premiumUnconfirmed"), t("premiumUnconfirmedText"));
    } catch (e: any) { notify(t(kind === "buy" ? "purchaseFail" : "plansFail"), kind === "buy" ? e.message : ""); } finally { setBusy(null); }
  }

  const benefits = [["infinite", t("premiumUnlimited")], ["heart", t("premiumFree")], ["calendar", t("premiumCancel")]] as const;
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
      <View style={s.hero}>
        <Image source={require("./assets/photos/hero.jpg")} style={s.heroImg} resizeMode="cover" />
        <LinearGradient pointerEvents="none" colors={["rgba(8,8,12,0.25)", "rgba(8,8,12,0)", C.bg]} locations={[0, 0.35, 1]} style={StyleSheet.absoluteFill} />
        <Pressable onPress={onClose} style={s.close} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("cancel")}>
          <Ionicons name="close" size={22} color="#fff" />
        </Pressable>
      </View>
      <View style={s.body}>
        <Text style={s.title}>{t("premiumTitle")}</Text>
        <Text style={s.sub}>{sub.left ? t("premiumLeft", { n: sub.left }) : t("premiumNoneLeft", { n: sub.freeLimit })}</Text>
        <View style={s.benefits}>
          {benefits.map(([icon, text]) => <View key={icon} style={s.benefit}>
            <Ionicons name={icon} size={20} color={C.brandDark} /><Text style={s.benefitText}>{text}</Text>
          </View>)}
        </View>

        {!canBuy ? <Text style={s.note}>{t("premiumAndroidOnly")}</Text>
          : plans === null ? <ActivityIndicator color={C.brand} style={{ marginVertical: 36 }} />
          : plans.length === 0 ? <>
            <Text style={s.note}>{t("plansFail")}</Text>
            <Pressable onPress={load} style={[s.btn, s.btnQuiet]} accessibilityRole="button"><Text style={s.btnText}>{t("tryAgainBtn")}</Text></Pressable>
          </>
          : <>
            <View style={s.plans}>
              {plans.map(p => <Pressable key={p.id} onPress={() => setChosen(p.id)} style={[s.plan, p.id === chosen && s.planOn]}
                accessibilityRole="radio" accessibilityState={{ checked: p.id === chosen }}>
                <Text style={s.planText}>{priceText(t, p)}</Text>
                <Ionicons name={p.id === chosen ? "checkmark-circle" : "ellipse-outline"} size={22} color={p.id === chosen ? C.brand : C.faint} />
              </Pressable>)}
            </View>
            <Pressable onPress={() => plan && run("buy", () => sub.buy(plan))} disabled={!plan || !!busy} style={[s.btn, !!busy && { opacity: 0.7 }]} accessibilityRole="button">
              {busy === "buy" ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>{t("subscribe")}</Text>}
            </Pressable>
            {plan && <Text style={s.terms}>{t("subscribeTerms", { p: priceText(t, plan) })}</Text>}
          </>}

        <View style={s.links}>
          {canBuy && <Pressable onPress={() => run("restore", sub.restore)} disabled={!!busy} hitSlop={8} accessibilityRole="button">
            <Text style={s.link}>{t("restore")}</Text>
          </Pressable>}
          <Pressable onPress={() => Linking.openURL(privacyUrl).catch(() => {})} hitSlop={8} accessibilityRole="link">
            <Text style={s.link}>{t("privacyPolicy")}</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  </Modal>;
}

const base = StyleSheet.create({
  page: { flexGrow: 1, paddingBottom: 32 },
  hero: { height: 260 },
  heroImg: { width: "100%", height: "100%" },
  close: { position: "absolute", top: Platform.OS === "web" ? 20 : 48, left: 20, width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" },
  body: { paddingHorizontal: 22, marginTop: -28 },
  title: { fontSize: 30, lineHeight: 38, fontWeight: "800", color: C.text },
  sub: { fontSize: 15.5, lineHeight: 23, color: C.sub, marginTop: 6 },
  benefits: { gap: 14, marginTop: 24 },
  benefit: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  benefitText: { flex: 1, fontSize: 15.5, lineHeight: 22, color: C.text, fontWeight: "500" },
  plans: { gap: 10, marginTop: 28 },
  plan: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 62, paddingHorizontal: 18, borderRadius: 20, backgroundColor: C.card, borderWidth: 1.5, borderColor: C.line },
  planOn: { borderColor: C.brand, backgroundColor: C.brandSoft },
  planText: { flex: 1, fontSize: 17, fontWeight: "700", color: C.text },
  btn: { minHeight: 58, borderRadius: 999, backgroundColor: C.brand, alignItems: "center", justifyContent: "center", marginTop: 16, paddingHorizontal: 20 },
  btnQuiet: { backgroundColor: C.fill },
  btnText: { fontSize: 16.5, fontWeight: "700", color: "#fff" },
  terms: { fontSize: 13, lineHeight: 19, color: C.sub, textAlign: "center", marginTop: 12 },
  note: { fontSize: 14.5, lineHeight: 21, color: C.sub, marginTop: 28 },
  links: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 24, marginTop: 26 },
  link: { fontSize: 14, color: C.brandDark, fontWeight: "600" },
});
const sBrand = withFont(base);
