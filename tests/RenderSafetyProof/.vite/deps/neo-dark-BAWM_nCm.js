import { t as DEFAULT_FONT_FAMILY } from "./fonts-BiQsOqe_.js";
import { n as darkenedScale, o as BASE_PLOT, r as gitPalettes, u as LABEL_SCALE } from "./base-scales-CA7XbudG.js";
import { n as DARK_HUE_SOURCES, o as gitLabelRules } from "./scales-Bz135fC8.js";
import { n as REDUX_PADDING, t as NEO_ARROWHEADS } from "./geometry-BQETk_K1.js";
import { i as REDUX_DARK_SERIES } from "./redux-dark-values-F6l5k1O1.js";
// node_modules/@mermaid-js/core/dist/theme/specs/neo-dark.js
/**
* v12 `theme-neo-dark.js`: fixed `git0`–`git7` (the dark theme's pie colours), always lightened
* by 25 (`gitDarkMode`), whatever `darkMode` is (D267).
*/
var NEO_DARK_GIT = gitPalettes([
	"#0b0000",
	"#4d1037",
	"#3f5258",
	"#4f2f1b",
	"#6e0a0a",
	"#3b0048",
	"#995a01",
	"#154706"
], "lightenHsl");
var neoDark = {
	name: "neo-dark",
	dark: true,
	family: "neo",
	base: {
		primaryColor: "#1f2020",
		secondaryColor: "#474949",
		tertiaryColor: "#201f1f",
		background: "#333333",
		primaryTextColor: "#e0dfdf",
		lineColor: "#cccccc",
		fontFamily: DEFAULT_FONT_FAMILY,
		fontSize: "14px"
	},
	tokens: {
		strokeWidth: 2,
		clusterStrokeWidth: 1,
		radius: 3,
		fontWeight: "normal",
		spacing1: 4,
		spacing2: 8,
		spacing3: 16,
		...NEO_ARROWHEADS,
		...REDUX_PADDING,
		useGradient: true
	},
	rules: { ...gitLabelRules("invert(lightenHsl(#1f2020, 16%))", "#cccccc") },
	values: {
		dropShadow: "drop-shadow(1px 2px 2px rgb(185 185 185 / 0.2))",
		mainBkg: "#2a2020",
		textColor: "#cccccc",
		primaryBorderColor: "#cccccc",
		secondaryTextColor: "#b9b7b7",
		tertiaryTextColor: "#dfe0e0",
		nodeTextColor: "#e0dfdf",
		titleColor: "#dfe0e0",
		border2: "#ffffff40",
		noteBkgColor: "#fff5ad",
		mutedBorder: "#2e3030",
		errorBkgColor: "#201f1f",
		errorTextColor: "#dfe0e0",
		gradientStart: "#0042eb",
		gradientStop: "#eb0042"
	},
	palettes: {
		plotColorArray: BASE_PLOT,
		...darkenedScale(DARK_HUE_SOURCES, 25),
		cScaleLabel: LABEL_SCALE,
		seriesColorArray: REDUX_DARK_SERIES,
		...NEO_DARK_GIT
	},
	darkModePalettes: {
		...darkenedScale(DARK_HUE_SOURCES, 75),
		gitBranchLabel: NEO_DARK_GIT.gitBranchLabel.map(() => "black")
	}
};
export { neoDark as default };
