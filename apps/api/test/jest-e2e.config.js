// End-to-end tests: test/**/*.e2e-spec.ts, run against the real seeded database.
const base = require('../jest.config.js');

/** @type {import('jest').Config} */
module.exports = {
  ...base,
  rootDir: '.',
  testRegex: '.*\\.e2e-spec\\.ts$',
  testTimeout: 30000,
};
