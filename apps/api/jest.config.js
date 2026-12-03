// Unit tests: src/**/*.spec.ts
//
// NestJS 12 ships as ES modules. Node 22 can load them from our CommonJS app, but Jest's own
// module loader cannot (it needs Node 24.9+). So Jest compiles @nestjs packages to CommonJS
// with SWC, the same way it compiles our TypeScript. SWC only strips types and does no type
// checking, which is why `pnpm typecheck` runs separately.

/** @type {import('@swc/core').Options} */
const swcOptions = {
  jsc: {
    parser: { syntax: 'typescript', decorators: true },
    // Nest's dependency injection needs the old decorators plus emitted type metadata.
    transform: { legacyDecorator: true, decoratorMetadata: true },
    target: 'es2023',
  },
  module: { type: 'commonjs' },
};

/** @type {import('jest').Config} */
module.exports = {
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  transform: { '^.+\\.(t|j)s$': ['@swc/jest', swcOptions] },
  // Skip node_modules as usual, EXCEPT @nestjs packages (pnpm keeps them under node_modules/.pnpm).
  transformIgnorePatterns: ['node_modules/(?!\\.pnpm|@nestjs)'],
  // The generated Prisma client imports "./enums.js" while the file on disk is enums.ts.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  testEnvironment: 'node',
};
