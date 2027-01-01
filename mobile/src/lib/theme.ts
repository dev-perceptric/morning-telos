// The web app's colors (web/src/app/mt.css), with dark values of our own, and iOS text sizes that grow with the
// person's setting.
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

export const type = {
  title: { fontSize: 28, lineHeight: 34, fontWeight: "700" },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: "600" },
  strong: { fontSize: 17, lineHeight: 23, fontWeight: "600" },
  body: { fontSize: 17, lineHeight: 24 },
  sub: { fontSize: 15, lineHeight: 21 },
  small: { fontSize: 13, lineHeight: 18 },
} satisfies Record<string, TextStyle>;
