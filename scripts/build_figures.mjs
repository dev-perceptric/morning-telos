#!/usr/bin/env node
// Builds site/assets/figures.js: the animated drawings in web/src/lib/figures as one plain script for the website.
// Needs Node 22.13 or later and nothing else. Usage: node scripts/build_figures.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const FROM = new URL("../web/src/lib/figures/", import.meta.url);
// A whole import line, like: import { proj } from "./iso.ts";
// https://regex101.com/?flavor=javascript&flags=gm&regex=%5Eimport%5Cb%5B%5E%3B%5D*%3B%24&testString=import%20%7B%20proj%20%7D%20from%20%22.%2Fiso.ts%22%3B
const IMPORT = /^import\b[^;]*;$/gm;
// The word "export" at the start of a line.
// https://regex101.com/?flavor=javascript&flags=gm&regex=%5Eexport%20&testString=export%20const%20TURN%20%3D%2014%3B
const EXPORT = /^export /gm;

// Each file only uses the ones before it, and no two share a name, so they can sit in one function.
const parts = ["iso", "figures", "play", "pages", "site"].map((n) => stripTypeScriptTypes(readFileSync(new URL(`${n}.ts`, FROM), "utf8")).replace(IMPORT, "").replace(EXPORT, ""));
const out = `// Made by scripts/build_figures.mjs from web/src/lib/figures. Change those files, then run it again.\n(() => {\n"use strict";\n${parts.join("\n")}\n})();\n`;
new Function(out); // Fails here if the parts don't fit together.
writeFileSync(new URL("../site/assets/figures.js", import.meta.url), out);
console.log("wrote site/assets/figures.js", out.length);
