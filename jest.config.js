import { existsSync } from "node:fs";
import nextJest from "next/jest.js";

const createJestConfig = nextJest({
  dir: "./",
});

// Local demo sources are provisioned outside Git. Keep a clean checkout's test
// suite runnable while including the demos wherever their sources are present.
const localDemoSuites = [
  ["./src/app/dev/qfmu/page.js", "QfmuPreviewPage"],
  ["./src/components/simulation/digital-twin/LocalGlbDemoPreview.js", "LocalGlbDemoPreview"],
  ["./src/app/api/dev/glb-demo/[demo]/[...resource]/route.js", "localGlbDemoRoutes"],
  ["./src/app/dev/mass-spring-oscillator/app.js", "standaloneTwinApps"],
  ["./src/app/dev/jaxonomy-dc-motor/app.js", "standaloneTwinApps"],
  ["./src/app/dev/mass-spring-oscillator/springScene.js", "standaloneTwinScenes"],
  ["./src/app/dev/jaxonomy-dc-motor/motorScene.js", "standaloneTwinScenes"],
];
const missingLocalDemoSuites = [...new Set(localDemoSuites
  .filter(([source]) => !existsSync(new URL(source, import.meta.url)))
  .map(([, suite]) => `/${suite}\\.test\\.js$`))];

/** @type {import('jest').Config} */
const customJestConfig = {
  testEnvironment: "jsdom",
  // Keep the child-process pool bounded on high-core developer workstations.
  maxWorkers: 2,
  setupFilesAfterEnv: ["<rootDir>/src/test-utils/setupTests.js"],
  testPathIgnorePatterns: ["<rootDir>/.next/", "<rootDir>/node_modules/", ...missingLocalDemoSuites],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
  },

  // COVERAGE SETTINGS
  collectCoverageFrom: [
    "src/**/*.{js,jsx}",
    "!src/**/*.stories.{js,jsx}",
    "!src/**/*.test.{js,jsx}",
    "!src/**/*.spec.{js,jsx}",
    "!src/test-utils/**",
    "!src/contracts/**", // generated ABI bundles, not part of app logic
    "!src/utils/blockchain/networkConfig.js", // environment mapping constants
    "!src/utils/dev/**", // dev-only helpers and fixture data
    "!src/**/*.config.js",
  ],

  coverageThreshold: {
    global: {
      branches: 70,
      functions: 80,
      lines: 80,
      statements: 80,
    },
  },

  coverageProvider: "v8",

  coverageReporters: ["text", "lcov", "html", "json-summary"],

  testMatch: [
    "<rootDir>/src/**/__tests__/**/*.{js,jsx}",
    "<rootDir>/src/**/*.{test,spec}.{js,jsx}",
  ],

  transformIgnorePatterns: ["/node_modules/(?!(wagmi|viem|next)/)"],
};

const loadJestConfig = createJestConfig(customJestConfig);

export default async function jestConfig() {
  const config = await loadJestConfig();
  // Three's CommonJS entry now loads ESM. Transform Three and its addons so Jest
  // can exercise real scene geometry and raycasting on the project's Node version.
  return {
    ...config,
    transformIgnorePatterns: config.transformIgnorePatterns.map((pattern) =>
      pattern.replace("/node_modules/", "/node_modules/(?!three/)"),
    ),
  };
}
