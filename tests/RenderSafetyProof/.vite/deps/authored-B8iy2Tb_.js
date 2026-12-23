import { l as checkCssColor } from "./style-CajS8vFJ.js";
// node_modules/@mermaid-js/shared/dist/config/authored.js
/**
* The theme colours an author wrote (D766). `Theme` resolves an author's value but does not say
* whose a value is, so a diagram that must tell the author's colour from the theme's reads the
* config the theme was built from. Venn lets an author's `venn<k>` win over its palette; timeline
* names the `cScale` entries its active paint ignores.
*/
/**
* The names of `config.themeVariables` that hold a colour the theme accepts. A value the theme
* drops (not a string, empty, or not a CSS colour) is not counted as written.
*/
function authoredColours(config) {
	const vars = config.themeVariables;
	const names = /* @__PURE__ */ new Set();
	if (typeof vars !== "object" || vars === null) return names;
	for (const [name, v] of Object.entries(vars)) if (typeof v === "string" && checkCssColor(v) !== void 0) names.add(name);
	return names;
}
export { authoredColours as t };
