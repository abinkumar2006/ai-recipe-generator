import React, { useEffect, useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import type { translator } from "./i18n";
import { canPay } from "./pay";
import { C, withFont } from "./theme";
import type { Plan, PlanId, SubscribeResult, Subscription } from "./useSubscription";

type T = ReturnType<typeof translator>["t"];
type Notify = (title: string, message?: string, buttons?: { text: string; onPress?: () => void; style?: "cancel" | "destructive" }[]) => void;
type Shared = { sub: Subscription; t: T; brandFont: boolean; notify: Notify };
const priceText = (t: T, plan: Plan) => t(plan.id === "monthly" ? "perMonth" : "perYear", { p: plan.price });

/**
 * The screen shown when the free recipes run out. The website sells the plans here. Phones only say that Premium is
 * on the website and accept a code: Google Play forbids a link or button that leads to another way to pay.
 */
export function PremiumSheet({ visible, onClose, sub, t, brandFont, privacyUrl, notify }: Shared & { visible: boolean; onClose: () => void; privacyUrl: string }) {
  const s = brandFont ? sBrand : base;
  const [chosen, setChosen] = useState<PlanId>("monthly");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"pay" | "code" | "plans" | null>(null);
  const plan = sub.plans.find(p => p.id === chosen);

  async function load() { setBusy("plans"); await sub.refresh(); setBusy(null); }
  useEffect(() => { if (visible && canPay && !sub.plans.length) load(); }, [visible]);

  async function run(kind: "pay" | "code", action: () => Promise<SubscribeResult>) {
    setBusy(kind);
    try {
      const result = await action();
      if (result === "closed") return;
      if (result === "none") { notify(t("codeBad"), t("codeBadText")); return; }
      if (result === "active" || kind === "pay") { onClose(); setCode(""); }
      if (result === "active") notify(t("premiumThanks"), kind === "pay" ? `${t("premiumThanksText")} ${t("codeHelp")}` : t("premiumThanksText"));
      else if (result === "pending") notify(t("premiumPending"), t("premiumPendingText"));
      else notify(t("premiumUnconfirmed"), kind === "pay" ? t("premiumUnconfirmedText") : t("tryAgain"));
    } catch (e: any) { notify(t("purchaseFail"), e.message || t("tryAgain")); } finally { setBusy(null); }
  }

  const benefits = [["infinite", t("premiumUnlimited")], ["heart", t("premiumFree")], ["calendar", t("premiumCancel")]] as const;
  const links = canPay
    ? [[t("terms"), "/terms"], [t("refunds"), "/refunds"], [t("privacyPolicy"), privacyUrl]]
    : [[t("privacyPolicy"), privacyUrl]];
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={s.page} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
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

        {!canPay ? <Text style={s.website}>{t("premiumOnWebsite")}</Text>
          : busy === "plans" ? <ActivityIndicator color={C.brand} style={{ marginVertical: 36 }} />
          : !plan ? <>
            <Text style={s.note}>{t("plansFail")}</Text>
            <Pressable onPress={load} style={[s.btn, s.btnQuiet]} accessibilityRole="button"><Text style={s.btnText}>{t("tryAgainBtn")}</Text></Pressable>
          </>
          : <>
            <View style={s.plans}>
              {sub.plans.map(p => <Pressable key={p.id} onPress={() => setChosen(p.id)} style={[s.plan, p.id === chosen && s.planOn]}
                accessibilityRole="radio" accessibilityState={{ checked: p.id === chosen }}>
                <Text style={s.planText}>{priceText(t, p)}</Text>
                <Ionicons name={p.id === chosen ? "checkmark-circle" : "ellipse-outline"} size={22} color={p.id === chosen ? C.brand : C.faint} />
              </Pressable>)}
            </View>
            <Pressable onPress={() => run("pay", () => sub.subscribe(chosen))} disabled={!!busy} style={[s.btn, !!busy && { opacity: 0.7 }]} accessibilityRole="button">
              {busy === "pay" ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>{t("subscribe")}</Text>}
            </Pressable>
            <Text style={s.terms}>{t("payMethods")}{"\n"}{t("subscribeTerms", { p: priceText(t, plan) })}</Text>
          </>}

        <View style={s.codeBox}>
          <Text style={s.codeLabel}>{t("haveCode")}</Text>
          <View style={s.codeRow}>
            <TextInput style={s.codeInput} value={code} onChangeText={setCode} placeholder="sub_…" placeholderTextColor={C.faint}
              autoCapitalize="none" autoCorrect={false} accessibilityLabel={t("premiumCode")} />
            <Pressable onPress={() => run("code", () => sub.activate(code.trim()))} disabled={!code.trim() || !!busy} style={[s.codeBtn, (!code.trim() || !!busy) && { opacity: 0.5 }]} accessibilityRole="button">
              {busy === "code" ? <ActivityIndicator color="#fff" /> : <Text style={s.codeBtnText}>{t("activate")}</Text>}
            </Pressable>
          </View>
        </View>

        <View style={s.links}>
          {links.map(([label, href]) => <Pressable key={href} onPress={() => Linking.openURL(href).catch(() => {})} hitSlop={8} accessibilityRole="link">
            <Text style={s.link}>{label}</Text>
          </Pressable>)}
        </View>
      </View>
    </ScrollView>
  </Modal>;
}

/** Premium in Profile: free recipes left, or the subscriber's code, dates and cancel button. */
export function PremiumSection({ sub, t, brandFont, notify, locale, onOpen }: Shared & { locale: string; onOpen: () => void }) {
  const s = brandFont ? sBrand : base;
  if (!sub.premium) {
    return <Pressable onPress={onOpen} style={s.card} accessibilityRole="button">
      <View style={s.cardRow}>
        <Ionicons name="star" size={20} color={C.warnText} />
        <Text style={s.cardTitle}>{sub.left ? t("premiumLeft", { n: sub.left }) : t("premiumNoneLeft", { n: sub.freeLimit })}</Text>
        <Ionicons name="chevron-forward" size={17} color={C.faint} />
      </View>
    </Pressable>;
  }
  const date = sub.expiresAt && new Date(sub.expiresAt).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
  async function cancel() {
    try { await sub.cancel(); notify(t("premiumCancelled")); }
    catch (e: any) { notify(t("cancelFail"), e.message || t("tryAgain")); }
  }
  return <View style={s.card}>
    <View style={s.cardRow}>
      <Ionicons name="star" size={20} color={C.warnText} />
      <Text style={s.cardTitle}>{t("premiumActive")}</Text>
      {!!date && <Text style={s.cardText}>{t(sub.willRenew ? "renewsOn" : "endsOn", { d: date })}</Text>}
    </View>
    <Text style={s.code} selectable>{t("premiumCode")}: {sub.code}</Text>
    <Text style={[s.cardText, { marginTop: 4 }]}>{t("codeHelp")}</Text>
    <View style={s.cardLinks}>
      <Pressable onPress={() => Share.share({ message: sub.code }).catch(() => {})} hitSlop={8} accessibilityRole="button"><Text style={s.link}>{t("share")}</Text></Pressable>
      {sub.willRenew && <Pressable hitSlop={8} accessibilityRole="button" onPress={() => notify(t("cancelPremiumQ"), t("cancelPremiumText"), [
        { text: t("keepPremium"), style: "cancel" }, { text: t("cancelPremium"), style: "destructive", onPress: cancel },
      ])}><Text style={s.link}>{t("cancelPremium")}</Text></Pressable>}
    </View>
  </View>;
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
  codeBox: { marginTop: 28, gap: 10 },
  codeLabel: { fontSize: 14.5, fontWeight: "600", color: C.text },
  codeRow: { flexDirection: "row", gap: 10 },
  codeInput: { flex: 1, minWidth: 0, minHeight: 52, borderRadius: 16, paddingHorizontal: 16, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, color: C.text, fontSize: 15 },
  codeBtn: { minHeight: 52, borderRadius: 16, paddingHorizontal: 18, backgroundColor: C.fill, alignItems: "center", justifyContent: "center" },
  codeBtnText: { fontSize: 15, fontWeight: "700", color: C.text },
  card: { backgroundColor: C.card, borderRadius: 24, padding: 18 },
  cardRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: "700", color: C.text },
  cardText: { fontSize: 14, lineHeight: 20, color: C.sub },
  code: { fontSize: 15, fontWeight: "700", color: C.text, marginTop: 14 },
  cardLinks: { flexDirection: "row", flexWrap: "wrap", gap: 22, marginTop: 16 },
  terms: { fontSize: 13, lineHeight: 19, color: C.sub, textAlign: "center", marginTop: 12 },
  website: { fontSize: 16.5, lineHeight: 25, color: C.text, fontWeight: "600", marginTop: 28 },
  note: { fontSize: 14.5, lineHeight: 21, color: C.sub, marginTop: 28 },
  links: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 24, marginTop: 26 },
  link: { fontSize: 14, color: C.brandDark, fontWeight: "600" },
});
const sBrand = withFont(base);
