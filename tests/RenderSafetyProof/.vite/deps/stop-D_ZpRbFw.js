// node_modules/@mermaid-js/core/dist/parser-kit/stop.js
/**
* The statement-level stop sentinel every hand-written diagram parser repeats.
*/
/**
* Thrown inside a parser after a diagnostic is recorded; caught at statement level. One
* instance, so its stack is captured once.
*/
var Stop = class extends Error {};
var STOP = /* @__PURE__ */ new Stop();
export { STOP as t };
