/* Colours and fonts shared by every screen. */
export const C = {
  bg: "#08080C", card: "#17171F", text: "#FFFFFF", sub: "#A3A3B8", faint: "#6A6A80", ink: "#0B0B10",
  line: "#2B2B38", lineSoft: "#20202A", fill: "#20202A", brand: "#7C5CFA", brandDark: "#C9BBFF", brandSoft: "#271F4D",
  ok: "#3DD68C", rose: "#FF6B8A", warnBg: "#2E2610", warnText: "#F5D27A", dark: "#121218",
};

/** Maps fontWeight to the matching Plus Jakarta Sans file (custom fonts ignore fontWeight on Android). */
const FONT: Record<string, string> = { "400": "PlusJakartaSans_400Regular", "500": "PlusJakartaSans_500Medium", "600": "PlusJakartaSans_600SemiBold", "700": "PlusJakartaSans_700Bold", "800": "PlusJakartaSans_800ExtraBold" };
export function withFont<T extends Record<string, any>>(input: T): T {
  const styles: any = {};
  for (const k of Object.keys(input)) styles[k] = { ...input[k] };
  for (const k of Object.keys(styles)) {
    const st = styles[k];
    if (st && typeof st === "object" && "fontSize" in st) { st.fontFamily = FONT[String(st.fontWeight || "400")]; delete st.fontWeight; }
  }
  return styles;
}
