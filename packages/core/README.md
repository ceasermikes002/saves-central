# `@saves-central/core`

Zero-dependency TypeScript domain models, response validators/parsers, and a transport-agnostic API client shared across Saves Central clients.

- **`mobile/`** imports `@saves-central/core` directly via `tsconfig.json` path mapping and `metro.config.js` `watchFolders`.
- **`frontend/`** remains self-contained for standalone Vercel Root Directory deploys and can switch to importing `@saves-central/core` once a root monorepo deploy is configured.
