import { t as Canvas } from "./canvas-ctIaJ_vt.js";
import { r as drawText } from "./draw-r3oZ7pT4.js";
// node_modules/@mermaid-js/diagram-info/dist/ascii.js
/** The info diagram's `ascii` hook (DESIGN §12.1): `v<version>`, no trailing spaces. */
function ascii(_model, layout, ctx) {
	const canvas = new Canvas(0, 0, ctx.styleCells);
	drawText(canvas, 0, 0, layout.text);
	canvas.ownership?.finish(0, 0, []);
	return canvas.toString();
}
export { ascii };
