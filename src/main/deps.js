// Bundled into dist/vendor/deps.js, so the packaged app needs no node_modules.
module.exports = {
  satisfies: require('semver/functions/satisfies'),
  maxSatisfying: require('semver/ranges/max-satisfying'),
  validRange: require('semver/ranges/valid'),
  cjsExports: require('cjs-module-lexer').parse,
};
