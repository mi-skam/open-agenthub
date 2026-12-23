// node_modules/@mermaid-js/core/dist/text/font-size.js
var SIZE_KEYWORDS = {
	"xx-small": 9,
	"x-small": 10,
	small: 13,
	medium: 16,
	large: 18,
	"x-large": 24,
	"xx-large": 32
};
var PX_PER = {
	"": 1,
	px: 1,
	pt: 4 / 3,
	pc: 16,
	in: 96,
	cm: 96 / 2.54,
	mm: 96 / 25.4,
	rem: 16
};
var RELATIVE = {
	em: 1,
	ex: .5,
	ch: .5,
	"%": .01
};
var RE_FONT_SIZE = /^(\d+(?:\.\d+)?|\.\d+)([a-z%]*)$/i;
/**
* A checked `font-size` in px, measured as the browser draws it: units and keywords resolved
* against `base`. Undefined for what has no fixed size here (`vw`, `vh`).
*/
function fontSizePx(value, base) {
	if (typeof value !== "string" && typeof value !== "number") return void 0;
	const v = String(value).trim().toLowerCase();
	if (v === "smaller") return base / 1.2;
	if (v === "larger") return base * 1.2;
	if (SIZE_KEYWORDS[v] !== void 0) return SIZE_KEYWORDS[v];
	const m = RE_FONT_SIZE.exec(v);
	if (!m) return void 0;
	const n = Number(m[1]);
	const unit = m[2] ?? "";
	if (PX_PER[unit] !== void 0) return n * PX_PER[unit];
	if (RELATIVE[unit] !== void 0) return n * RELATIVE[unit] * base;
}
export { fontSizePx as t };
