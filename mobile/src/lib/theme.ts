// The web app's look (web/src/app/mt.css and telos.css) for the phone: its warm ink, clay and mint, and Inter with large
// light headings. Sizes grow with the person's text setting. Dark values are our own.
import { useColorScheme, type TextStyle } from "react-native";

const light = {
  bg: "#ffffff", group: "#f5f3f2", card: "#ffffff", sunk: "#f5f3f2", line: "rgba(46,41,38,0.14)", ink: "#2e2926", mute: "#6e6660",
  onInk: "#ffffff", clay: "#d97757", link: "#a84a28", tint: "#fcefe9", green: "#205525", greenBg: "#e6f3e7", amber: "#6b531c", amberBg: "#fcf1d8", red: "#b4410f",
};
const dark: typeof light = {
  bg: "#1b1816", group: "#141110", card: "#282421", sunk: "#282421", line: "rgba(246,241,237,0.16)", ink: "#f6f1ed", mute: "#b5aaa2",
  onInk: "#1b1816", clay: "#d97757", link: "#f0a184", tint: "#43291f", green: "#9fdca5", greenBg: "#1f3722", amber: "#ecd08f", amberBg: "#3d3218", red: "#ff9c87",
};
export type Colors = typeof light;
export const useColors = (): Colors => (useColorScheme() === "dark" ? dark : light);

/** The colored ground at the top of a screen, and the drawing on it. The same by day and by night. */
const INK = "#2e2926";
export const STAGES = {
  clay: { bg: "#e58a6b", fg: INK, sub: "#45271a", dot: "rgba(46,41,38,0.2)", plate: "#ffffff", ink: INK, inner: "#cfc8c3", accent: "#a9f2c0", stroke: "#c15f3c" },
  mint: { bg: "#a9f2c0", fg: INK, sub: "#2b4a34", dot: "rgba(46,41,38,0.17)", plate: "#ffffff", ink: INK, inner: "#cfc8c3", accent: "#f0936f", stroke: "#c15f3c" },
  ink: { bg: INK, fg: "#ffffff", sub: "#d5ccc6", dot: "rgba(255,255,255,0.14)", plate: "#3d3733", ink: "#f6f1ed", inner: "#7d726b", accent: "#e58a6b", stroke: "#f0a184" },
  sand: { bg: "#f0d9a0", fg: INK, sub: "#54451f", dot: "rgba(46,41,38,0.17)", plate: "#ffffff", ink: INK, inner: "#cfc8c3", accent: "#e58a6b", stroke: "#c15f3c" },
} as const;
export type Tone = keyof typeof STAGES;
export type Ground = (typeof STAGES)[Tone];

export const font = { regular: "Inter_400Regular", medium: "Inter_500Medium", bold: "Inter_600SemiBold" } as const;
export const type = {
  display: { fontFamily: font.regular, fontSize: 36, lineHeight: 39, letterSpacing: -1.5 },
  title: { fontFamily: font.regular, fontSize: 30, lineHeight: 34, letterSpacing: -1.1 },
  heading: { fontFamily: font.medium, fontSize: 21, lineHeight: 26, letterSpacing: -0.5 },
  strong: { fontFamily: font.bold, fontSize: 16, lineHeight: 22, letterSpacing: -0.2 },
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 24, letterSpacing: -0.15 },
  sub: { fontFamily: font.regular, fontSize: 15, lineHeight: 21, letterSpacing: -0.1 },
  small: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
} satisfies Record<string, TextStyle>;
