import { t as DEFAULT_FONT_FAMILY } from "./fonts-BiQsOqe_.js";
import { a as hueSources, c as BASE_SERIES, i as gitSources, n as darkenedScale, o as BASE_PLOT, r as gitPalettes, u as LABEL_SCALE } from "./base-scales-CA7XbudG.js";
import { n as CLASSIC_PADDING, t as CLASSIC_ARROWHEADS } from "./classic-geometry-BO9ZJS12.js";
// node_modules/@mermaid-js/core/dist/theme/specs/base.js
var SOURCES = hueSources(true);
var GIT = gitSources("primaryColor", "secondaryColor", "tertiaryColor");
var base = {
	name: "base",
	dark: false,
	family: "classic",
	base: {
		primaryColor: "#fff4dd",
		secondaryColor: "adjustHue(primaryColor, -120)",
		tertiaryColor: "lightenHsl(adjustHue(primaryColor, 180), 5%)",
		background: "#f4f4f4",
		primaryTextColor: "#333333",
		lineColor: "invert(background)",
		fontFamily: DEFAULT_FONT_FAMILY,
		fontSize: "16px"
	},
	tokens: {
		strokeWidth: 1,
		clusterStrokeWidth: 1,
		radius: 5,
		fontWeight: "normal",
		spacing1: 4,
		spacing2: 8,
		spacing3: 16,
		...CLASSIC_ARROWHEADS,
		...CLASSIC_PADDING,
		useGradient: false
	},
	values: {
		noteBkgColor: "#fff5ad",
		noteTextColor: "#333333"
	},
	rules: {
		errorBkgColor: "tertiaryColor",
		errorTextColor: "tertiaryTextColor"
	},
	palettes: {
		plotColorArray: BASE_PLOT,
		...darkenedScale(SOURCES, 25),
		cScaleLabel: LABEL_SCALE,
		seriesColorArray: BASE_SERIES,
		...gitPalettes(GIT)
	},
	darkModePalettes: {
		...darkenedScale(SOURCES, 75),
		...gitPalettes(GIT, "lightenHsl", "black")
	}
};
export { base as default };
