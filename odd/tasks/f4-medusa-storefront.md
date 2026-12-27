# F4 — Storefront connected to Medusa

Objective: implement the `*.medusa.ts` adapters behind the existing ports, so `DATA_SOURCE=medusa` works and `DATA_SOURCE=mock` keeps working.
Delivery: one slice at a time, branch from `main` → PR → the owner merges with squash. Slice 1 branch: `feat/f4-catalog-medusa`. Runner: `pnpm test` (Vitest).

## Specs

- S1. "conectar la tienda a Medusa con DATA_SOURCE=medusa, implementando los adaptadores *.medusa.ts detrás de los puertos que ya existen. El contrato está en docs/contract-map.md del repo API."
- S2. "El modo mock (DATA_SOURCE=mock) tiene que seguir funcionando: no rompas las fixtures ni los tests existentes."
- S3. Slice 1: "Catálogo y búsqueda."
- S4. Slice 2: "Carrito."
- S5. Slice 3: "Cuenta, verificación de email y favoritos."
- S6. Slice 4: "Checkout con el Culqi simulado: Custom Checkout, la tarjeta nunca toca nuestro servidor. Seguí lo que dice #852 sobre el HTTP 400 de complete, leer la sesión de pago, x-storefront-secret y X-Forwarded-For."
- S7. Slice 5: "Pedidos, confirmación y seguimiento."
- S8. Slice 6: "AL FINAL, cuando F3c lo entregue: Libro de Reclamaciones real y el estado \"En importación\"."
- S9. Limits: read the API repository, never modify it; "No leas ni modifiques ningún .env"; missing contracts become requests to F3c (`coord/requests/<topic>`); board in `coord/f4-status`.
- S10. "Conventional Commits, sin atribución de IA, test-first, máximo una ronda de revisión (más una corrección) por porción."

## Tasks

- [x] T1 (S1–S3) Medusa client, configuration and price conversion. Route: inline. Commit 19ca750.
- [x] T2 (S1–S3) Products without a price (Apple line, ADR 0007): domain, views and UI. Route: inline. Commit 5b18f35.
- [x] T3 (S1–S3) Standard product, category and brand mapping. Route: inline. Commit 5f2bf7f.
- [ ] T4 (S1–S3) Catalog repository, composition root and caching: written. Live check pending: API PR #18 merged and the API restarted on it, plus the owner's `MEDUSA_*` variables.
- [ ] T5 (S4) Cart. Depends on availability (#855); server limits in #856.
- [ ] T6 (S5) Account, email verification, favorites. The address book needs `GET /store/ubigeo` (#857).
- [ ] T7 (S6) Checkout with simulated Culqi. BLOCKED: #857.
- [ ] T8 (S7) Orders, confirmation, tracking.
- [ ] T9 (S8) Complaints and "En importación". BLOCKED: F3c.

## Log

- L1 (2026-12-26), owner's request: quoted in S1–S10. Also: "una porción a la vez (rama desde main → PR → yo mergeo con squash → la siguiente rama sale del main actualizado)" and "Al cerrar, guarda un resumen de cierre de F4 con el formato de la #852 y dime su número."
- L2. API `main` @ 80ddaa3 has no custom routes for catalog, ubigeo or receipt. Medusa 2.22.7 store routes strip fields outside an allow-list, so linked specs and reviews cannot be read through `fields` (read in the installed code). Requests #855, #856, #857. F3c answered that #855 is its next slice.
- L3. No `product-listings` request: the adapter will load the whole published catalog and reuse the F1 filters, sort and accent-insensitive search (contract map, alternative of P2).
- L4. `fetch` instead of the JS SDK (contract map P1 lists it as the alternative): slice 3 must read Medusa's `Set-Cookie`, and every answer is validated with Zod anyway.
- L5. The seed stores no product images, so the adapter falls back to the category silhouettes. Medusa options have a title and no key, so the key is derived from the title.
- L6. T1–T3 written test-first against the installed Medusa code, NOT against live answers (no publishable key yet). To confirm in T4: the order of a product's options, `variant_rank` in the store answer, and `calculated_price` of a variant without a price.
- L7. Real product photos need two things before the mapper can use them: a size (Medusa stores none) and an allowed host in `next.config.ts`. Until then every product shows its category silhouette.
- L8. Checks at c366dc3 plus T3: lint, typecheck, 2,190 tests and `pnpm build` (mock) pass. `pnpm build-storybook` not run yet. Risk: item 3 (shared UI props `price` now accept null; existing callers unchanged).
- L9 (2026-12-27). T4 written against the contract of API PR #18 (branch feat/f3c-catalog-read-routes @ 569810b, read in the code, open). Until the procurement module exists that route answers `unavailable` for backorder variants, so the 7 backorder products read "Agotado" with `DATA_SOURCE=medusa`.
- L10. With `DATA_SOURCE=medusa` the cart, account, checkout, orders and complaints modules still throw: the store is only usable end to end once their slices land. Keep `mock` until then.
- L11 (2026-12-27). Full suite 2,202 tests, lint and typecheck pass with T4. `pnpm build` not repeated after T4 (low memory on the machine): run it before the PR.
