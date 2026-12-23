import { h as paletteSlots } from "./base-scales-CA7XbudG.js";
import { t as DEFAULT_FONT_FAMILY } from "./fonts-BiQsOqe_.js";
import theme$1 from "./redux-dark-color-BwYONKD5.js";
// node_modules/@mermaid-js/core/dist/theme/specs/dark.js
var INK = "#e8e9f7";
var BORDER = "#8a8ff5";
var theme = {
	...theme$1,
	name: "dark",
	family: "indigo",
	base: {
		...theme$1.base,
		fontFamily: DEFAULT_FONT_FAMILY,
		background: "#13141f",
		primaryTextColor: INK,
		lineColor: INK
	},
	palettes: {
		...theme$1.palettes,
		plotColorArray: ["#7175cf", ...paletteSlots((i) => `borderColorArray${(i + 2) % 12}`)]
	},
	tokens: {
		...theme$1.tokens,
		diamondRadius: 4
	},
	values: {
		...theme$1.values,
		primaryBorderColor: BORDER,
		nodeBorder: BORDER,
		mainBkg: "#23254a",
		textColor: INK,
		nodeTextColor: INK,
		titleColor: INK
	}
};
export { theme as default };
