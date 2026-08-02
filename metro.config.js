const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

// ---------------------------------------------------------------------------
// This repo holds two unrelated projects: the ExamPrepAI Expo app at the root,
// and CardGuard (a plain web app) under /cardguard.
//
// Metro watches the whole project root, so without this it would crawl
// cardguard/web/node_modules — which carries its own React 19 alongside the
// React 18.3.1 React Native needs. Two copies of React in one module graph is
// the classic duplicate-module failure, and even when it resolves cleanly it
// is ~1800 modules of watcher work Metro should never do.
//
// If CardGuard ever moves to its own repository, delete this block.
// ---------------------------------------------------------------------------
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cardguardDir = path.resolve(__dirname, "cardguard");

config.resolver.blockList = [
  new RegExp(`^${escapeRegExp(cardguardDir + path.sep)}.*`),
];

module.exports = withNativeWind(config, { input: "./global.css" });
