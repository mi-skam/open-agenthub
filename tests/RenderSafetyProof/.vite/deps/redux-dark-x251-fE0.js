import { n as DARK_HUE_SOURCES, o as gitLabelRules, t as CONTRAST_LABELS } from "./scales-Bz135fC8.js";
import { a as REDUX_DARK_TOKENS, i as REDUX_DARK_SERIES, n as REDUX_DARK_GIT, o as REDUX_DARK_VALUES, r as REDUX_DARK_GIT_DARK_MODE, t as REDUX_DARK_BASE } from "./redux-dark-values-F6l5k1O1.js";
import { n as darkenedScale, o as BASE_PLOT } from "./base-scales-CA7XbudG.js";
// node_modules/@mermaid-js/core/dist/theme/specs/redux-dark.js
var theme = {
	name: "redux-dark",
	dark: true,
	family: "redux",
	base: REDUX_DARK_BASE,
	tokens: REDUX_DARK_TOKENS,
	rules: { ...gitLabelRules("invert(lightenHsl(#1f2020, 16%))", "#cccccc") },
	values: REDUX_DARK_VALUES,
	palettes: {
		plotColorArray: BASE_PLOT,
		...darkenedScale(DARK_HUE_SOURCES, 25),
		cScaleLabel: CONTRAST_LABELS,
		seriesColorArray: REDUX_DARK_SERIES,
		...REDUX_DARK_GIT
	},
	darkModePalettes: {
		...darkenedScale(DARK_HUE_SOURCES, 75),
		...REDUX_DARK_GIT_DARK_MODE
	}
};
export { theme as default };
