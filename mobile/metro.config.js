const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "..");
const corePackageRoot = path.resolve(workspaceRoot, "packages/core");

const config = getDefaultConfig(projectRoot);

// Watch the linked shared package so Metro can bundle its source during development.
config.watchFolders = [...(config.watchFolders ?? []), corePackageRoot];

module.exports = config;
