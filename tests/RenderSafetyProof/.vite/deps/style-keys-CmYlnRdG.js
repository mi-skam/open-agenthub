import { _ as parseColor } from "./url-policy-WHk2otQH.js";
import { c as checkColor } from "./style-CajS8vFJ.js";
// node_modules/@mermaid-js/diagram-c4/dist/beta/model.js
/**
* Whether `model` is c4-beta's rather than legacy C4's (one `c4` plugin parses both, spec #730):
* by its `kind`, which only c4-beta's model has. Other fields either model may gain do not change
* the answer.
*/
function isC4Beta(model) {
	return "kind" in model;
}
// node_modules/@mermaid-js/diagram-c4/dist/beta/colour.js
/**
* The colour check of a c4-beta `style` value (D635): a word must be a CSS colour name core's
* `parseColor` knows, or `currentColor`; then every value goes through core's `checkColor`. The
* renderer and the legend share it, so a swatch shows what its items are drawn with.
*/
/** A word: what the lexer reads as an id, not a hex colour or a colour function. */
var RE_WORD = /^[\w-]+$/;
/** `currentColor`, in any case, as CSS reads it. */
var RE_CURRENT = /^currentColor$/i;
/** `value` as paint, or undefined when it is not a colour a style may give. */
function styleColour(value) {
	return !RE_WORD.test(value) || RE_CURRENT.test(value) || parseColor(value) ? checkColor(value) : void 0;
}
// node_modules/@mermaid-js/diagram-c4/dist/beta/style-keys.js
var PAINT_KEYS = /* @__PURE__ */ new Set([
	"fill",
	"stroke",
	"color",
	"line"
]);
/** The `style` statements of `model` by their target. */
function stylesByTarget(model) {
	const out = /* @__PURE__ */ new Map();
	for (const style of model.styles) {
		const target = out.get(style.target);
		if (target) target.push(style);
		else out.set(style.target, [style]);
	}
	return out;
}
/** The keys the statements for `targets`, in that order, give. */
function keysOf(styles, targets) {
	const keys = {};
	for (const target of targets) for (const style of styles.get(target) ?? []) for (const { key, value } of style.entries) if (PAINT_KEYS.has(key)) keys[key] = {
		key,
		value,
		target,
		ast: style.ast
	};
	return keys;
}
export { isC4Beta as i, stylesByTarget as n, styleColour as r, keysOf as t };
