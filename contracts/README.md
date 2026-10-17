# Contracts

The backend publishes its OpenAPI document at `/api/docs-json` when running. Export it here as `openapi.json`
and generate the typed clients from it (TypeScript for `admin/`, Dart for `mobile/`) so the three codebases cannot drift.
