// node_modules/@mermaid-js/core/dist/pipeline/cell-layout.js
var cellLayout = "@mermaid-js/core/cell-layout";
/** The layout part is present only on this text render's context. */
function layoutForUnits(model, ctx, ordinary) {
	return (ctx.units["@mermaid-js/core/cell-layout"] ?? ordinary)(model, ctx);
}
export { layoutForUnits as n, cellLayout as t };
