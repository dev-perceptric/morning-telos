// The app shares the web app's pure rules (../web/src/lib, imported as @web/...), so labels, words and limits are
// written once. Packages always come from this folder, never from web/node_modules.
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, "../web/src/lib")];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];
config.resolver.disableHierarchicalLookup = false;
module.exports = config;
