import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

/** ESLint (flat config): Next.js core-web-vitals + TypeScript rules. Run with `npm run lint`. */
const config = [
  { ignores: [".next/**", ".next-build/**", "node_modules/**", "data/**", "public/**", "next-env.d.ts", "*.tsbuildinfo"] },
  ...coreWebVitals,
  ...typescript,
  {
    rules: {
      // allow intentionally unused names prefixed with "_" (e.g. destructuring a field away)
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_", ignoreRestSiblings: true }],
      // certificate artwork and user uploads are data URLs; next/image adds nothing for them
      "@next/next/no-img-element": "off",
      // React Compiler rules (the compiler is not enabled). Pages read the clock on the server, once per request, and
      // dialogs and menus reset their state when they open, which is safe here.
      "react-hooks/purity": "off",
      "react-hooks/set-state-in-effect": "off",
    },
  },
  {
    files: ["scripts/**/*.{js,mjs,ts}"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
];

export default config;
