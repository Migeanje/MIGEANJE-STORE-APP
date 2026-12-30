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
- [x] T4 (S1–S3) Catalog repository, composition root, caching, live check. Route: inline. Commit df36eab, plus the live-check fixes.
- [x] T5 (S4) Cart: repository, live offers, sold-out lines, rejections. Route: inline. Branch `feat/f4-cart-medusa`. Server limits (#856) still pending in the API.
- [x] T6a (S5) Account: sign in and out, registration, email verification, password reset, profile, favorites, "Mis pedidos". Route: inline. Branch `feat/f4-account-medusa`.
- [x] T6b (S5) Address book. Route: inline. Branch `feat/f4-address-book-medusa`.
- [x] T7a (S6) Checkout steps: contact, receipt, shipping rates. Route: inline. Branch `feat/f4-checkout-steps-medusa`.
- [x] T7b (S6) Payment with simulated Culqi: token in the browser, session, complete, pending notice, 3DS. High risk (money): reviewed and verified. Route: inline. Branch `feat/f4-payment-medusa`.
- [x] T8 (S7) Orders, confirmation, tracking. Route: inline. Branch `feat/f4-orders-medusa`.
- [x] T9a (S8) Libro de Reclamaciones. Route: inline. Branch `feat/f4-complaints-medusa`.
- [x] T9b (S8) "En importación". Route: inline. Branch `feat/f4-backorder-medusa`.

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
- L12 (2026-12-27), owner: "seguimos con tu orden ORIGINAL de porciones (catálogo → carrito → cuenta → checkout → pedidos → reclamos). El cambio de orden de la #860 queda sin efecto." and "Te autorizo a pushear tus ramas de trabajo a origin [...] nada de force push, no mergees y no toques otros repos. Abrí el PR (o pasame el link) y yo lo mergeo con squash."
- L13. Live check against API main @ b64adba (PR #18). Every product was compared with the fixtures: 19 products, 56 variants, same order, prices (Apple has none), specs, categories, brands and texts. Differences: option keys (derived from titles), criteria order in two expert reviews (the API uses the category rubric's), and availability of the backorder products (L9).
- L14. The live check found two defects, fixed test-first: options came in arbitrary order (now from the variant title), and pages without a cart or session cookie still built those adapters, which broke the product page and `next build` under `medusa`.
- L15. `pnpm build` passes with `medusa` and with `mock`. Confirms L6: `calculated_price` is absent for Apple, `variant_rank` is 0 for every seeded variant and Medusa answers them in creation order.
- L16. Slice 1 merged by the owner with squash: PR #2, main fa6f2df.
- L17. Slice 2 design. `CartRepository.save` stays and the adapter diffs (contract map, "Cart"), so the use cases and the mock did not change. Domain change: a cart line may be `unavailable`; the F1 test "rejects an unavailable line" was replaced on purpose by "an unavailable line can never become an order" (`order.test.ts`).
- L18. Live check in a browser against API main @ b64adba: add, clamp to 5, change units, remove, reload, header count, cookie `cart_…` httpOnly; an unknown, foreign or malformed cookie shows an empty cart.
- L19. For slice 4: a price change alone is not a difference, so `save` does not reprice a Medusa line. The payment step must check that Medusa's own totals equal the ones shown.
- L20. Still duplicated: `MAX_LINE_QUANTITY` (cart) and `MAX_QUANTITY` (product page). ADR 0007 wants them gone, but the mock and the copy ("Puedes llevar hasta…" vs "Solo nos quedan…") use them. The product page may offer 5 when fewer are left; adding clamps and says so.
- L21. Slice 2 merged by the owner with squash: PR #3, main fa05eeb.
- L22. Slice 3 split in two: the address book needs `GET /store/ubigeo`, not on API main yet. "Mis pedidos" (`GET /store/customers/me/orders`) moved here from slice 5 because `/cuenta`, where signing in lands, shows it.
- L23. New port `AccountAuth`: hashing, credentials and sessions have no Medusa counterpart (contract map, "Ports with no Medusa counterpart"), so the seam moved one level up. `emailVerifiedAt` is the customer's `created_at` with Medusa and only means "verified".
- L24. Live check against API main @ b64adba with an `example.com` address: register, register again, sign in unconfirmed, wrong password, bad code, reset request, bad reset token, guest redirect. It found that Medusa answers 422 (not 400) for a customer that exists; fixed test-first. NOT checked live: confirming with a real code, an open session, profile, favorites and orders, because the code is only in the owner's API terminal or mailbox. The owner checks those before merging.
- L25. For F5: set `network.trustedProxyHops`; in production Medusa's session cookie is `Secure`, so the storefront must reach the API over https.
- L26. The adapter tests of this slice were written before the code but first run after it: no RED run was observed for them (except the 422 fix).
- L27 (2026-12-27). Slice 3 checks. Independent verifier: 1 high, 1 medium, 1 low. Native review (owner consent; lenses risk, resilience, reliability): approved and acknowledged, all findings advisory. One correction round, test-first (8 RED): a registration that stopped before the customer existed can be finished also after confirming the email; signing out clears the cookie even when Medusa fails; a throttled or failing confirmation is no longer an "expired link" and keeps the code; confirming and resetting name the client; a throttled sign-in says so; saving an address fails instead of losing it; the copy no longer claims an email was sent.
- L28. Not changed: a failing favorites route alone still fails the whole account (same backend, and an empty list would be a wrong answer). `trustedProxyHops` is a deploy requirement the code does not enforce (L25, F5).
- L29. Slice 3a merged by the owner with squash: PR #4, main 6609c5c. Its signed-in flow was checked live before the merge, with links made by a throwaway `medusa exec` script (the API shows no link without Resend; request #868): confirm, sign in, profile, favorites, orders (empty), sign out, reset; used links refused, older sessions closed.
- L30. #857 delivered (API PR #20, main 5650399). T6b uses `GET /store/ubigeo`.
- L31. Slice 3b merged by the owner with squash: PR #5, main c3a8907.
- L32. Slice 4 goes in two PRs so that the money part is reviewed alone: T7a (steps) and T7b (payment). The delivery estimate route (`GET /store/carts/:id/delivery-estimate`) is not used: the checkout shows business days from the rates, not dates.
- L33. The contact and receipt forms never rendered a `formError`; they do now ("No pudimos guardar tus datos").
- L34 (2026-12-27). T7a checked live against API main @ 5650399: S/ 10.00 for Miraflores, S/ 12.00 for Bellavista (Callao), S/ 20.00 for San Vicente de Cañete; step guards; the form keeps its values; boleta saved. With `medusa` the payment page still fails until T7b.
- L35 (2026-12-28). T7a merged by the owner with squash: PR #6, main 457bd6b. API main is 374a331 (#856 delivered: availability and quantity checks on the cart workflows).
- L36. T7b written: `scripts/culqi-simulator.mjs`, tokens in the browser, `payCart`, `payments.medusa.ts`. `CartRepository.save` now also reprices a line whose price changed (closes L19). Live check pending: the owner connects the API to the simulator.
- L37 (2026-12-28). T7b checked live against API main @ 374a331 and the simulator: declined, expired card, approved after two declines in the same cart, 3DS, uncertain answer (the page stops offering to pay, also after a reload), a cart changed in another tab (nothing charged, new total shown), two tabs paying at once (one charge, one order). No request carried card data. The confirmation page still fails with `medusa`: slice 5.
- L38. Every attempt that Medusa reverts uses up an order number (`display_id`), so numbers skip: MG-2026-000003 was followed by 000005.
- L39 (2026-12-28). Native review of T7b (owner's consent, lineage review-5bd138ff02757bac: risk, resilience, reliability): approved, no blocker, 9 advisory findings. The independent verifier was stopped twice without a result.
- L40. Correction round, test-first (11 RED, then GREEN): one bank verification per token; an uncertain payment survives a reload (`mg_pending_payment`); a session Medusa replaced during completion means a charge given back, so the answer is `pending`; a stale shipping price is chosen again instead of failing forever; time limits for Culqi's scripts (15 s) and fingerprint (5 s); an old decline no longer shows next to new field errors; a lost server-action answer shows the pending notice, not the error page. `culqi-checkout.ts` has its own tests now.
- L41. Residual: if the browser reloads while the first completion still runs, nothing here knows about it; the API's cart lock and charge lookup prevent the second charge (checked live with two tabs, L37). When the charge is given back, the API answers 500 and the customer sees the pending notice.
- L42 (2026-12-28). Correction round checked live against API main @ 374a331 and the simulator: an old decline disappears next to a new field error; 3DS places the order (MG-2026-000011); an uncertain payment keeps the notice after a reload; an answer cut off after the charge shows the notice, one charge and one order, and a reload finds an empty cart. For slice 5: that customer has no way to see the order except the email.
- L43. The independent verifier was stopped again without a result (usage limit). Pending before the PR: that verification (S6, read-only), then push and PR of T7b.
- L44 (2026-12-28). Independent verification of S6 (read-only, by reading): pass, no blocker, no path to a double charge or to an unseen total. Behavior against real Culqi stays unverified.
- L45. Fixed from it, test-first (2 RED): the customer's identity is resolved before the token is sent, so a missing `STOREFRONT_SERVER_SECRET` is an error and not a false "Ya registramos un pago"; a 200 without an order is `pending` (every refusal is a 400, API ADR 0005 F3b 4). Four more tests pin existing behavior: unreadable cart, lost order, session for another amount, several shipping options.
- L46. Left as they are: a session that stays `unknown` with no charge blocks its cart until someone settles it (by design in ADR 0005; the reconciliation job does not exist yet: request to F3c). Paying while offline shows the notice until a reload (safe side). For T8: a cart completed from another tab, or during a reload, sends the customer to an empty cart instead of the order.
- L47. The local full suite was stopped by the system (low memory, the API suite running at the same time). It last passed at 34ccb48; after the L45 change only the orders and route tests ran locally, and CI runs the full suite on the PR.
- L48 (2026-12-28). T7b merged by the owner with squash: PR #7, main 5a57663.
- L49. T8 found that the API's order view lacks what the contract map promises (delivery estimate, comprobante) and any buyer data, and that the API sends no order email: request #887, not a blocker. The pages show what the API answers and leave the rest out.
- L50. T8 written test-first: `OrderLookup` (mock and Medusa), overview views, optional panels in the two templates, `/checkout/pedido` for a paid cart whose browser never got the answer (closes the T8 note of L46). A canceled or refunded order opens its status, not a thank-you page.
- L51. T8 checked live against API main @ 374a331 and the simulator: confirmation (MG-2026-000015), tracking right after paying, wrong email (neutral answer), right email, refresh, confirmation by email, 375 px without sideways scroll, an answer lost after the charge opens its order after a reload (MG-2026-000017). Not seen live: refunds, canceled orders, the API's 429. The live check found the variant label repeating the name of a product without options: fixed test-first.
- L52 (2026-12-28). T8 reviewed (owner's consent, lineage review-32879048e75620eb: risk, reliability): approved, 3 advisory findings. Independent verification by reading: no way for a non-buyer to open an order; one defect in the paid-cart recovery.
- L53. Correction round, test-first (10 RED plus the route tests): an order that cannot be read (429, 409, 500) shows "Estamos revisando tu pedido" instead of the error page; an old cookie of a deleted cart no longer breaks `/checkout/pago`; the access of a lookup by email is sealed; `/carrito` recovers a paid cart too; route tests for the recovery. Checked live, with MG-2026-000018.
- L54. Left as they are: `discount_total` is not shown (the store has no discounts) and a refund on its way looks like a finished one (the API does not say which). A product added to a new cart before the recovery hides the order from that browser: number and email still open it.
- L55. The live checks used up the stock of the Prime Charger 100W in the owner's development database.
- L56. The first CI run of T8 failed on types in tests that the local `pnpm typecheck` had passed: its incremental cache (`tsconfig.tsbuildinfo`) was stale. Run `pnpm exec tsc --noEmit --incremental false` before pushing.
- L57 (2026-12-28). T8 merged by the owner with squash: PR #8, main 97dfe38. The API's complaints book is merged (its PR #23, 77237c1).
- L58. T9 split in two: T9a complaints, T9b "En importación", which F3c has ready on a branch: no new route, only new values (`backorder` with lead time and at most 2 units, `en_importacion` in the order status).
- L59. T9a written test-first against the merged contract. Live check pending: the owner's API still runs 374a331, without the complaints module.
- L60 (2026-12-28). T9a checked live against API main @ 77237c1: Hoja filed with its constancia, refresh, a stranger sees nothing, the form without JavaScript, the same submission with another text (explained, new id). Found and fixed test-first: with the connection cut, the page showed the error boundary, lost what was typed and would have filed a second Hoja; now sending again opened the same 000000003-2026. The owner's development book keeps 000000001 to 000000003-2026, marked as tests: sheets are never deleted.
- L61. The provider prints "Por definir" until the business identity is set, in the API (`BUSINESS_*`) and in `shared/config/business.ts`.
- L62 (2026-12-28). T9a reviewed (owner's consent, lineage review-3c67592ac10eae67: risk, resilience, reliability): approved, 2 advisory findings. Fixed test-first: the mock book ignored the submission id and filed a repeated Hoja twice. Left as it is: the storefront logs nothing when the API could not send the copy, because the API alerts the owner itself and the constancia says it.
- L63 (2026-12-28). T9a merged by the owner with squash: PR #9, main c234b5d. API main is ad50df7 (its PR #24: selling on order).
- L64. T9b: the catalog, cart and checkout already read `backorder`. Written test-first (4 RED): the confirmation and the status of an order in `en_importacion` explain the import, without a date or an email the API does not give. Live check pending: the owner's database has no demo supplier nor offers (the API's seed-check says so), so every backorder variant still reads "Agotado".
- L65 (2026-12-28). T9b checked live against API main @ ad50df7 and the simulator: 4 products of two categories read "En importación · llega en 15–20 días", at most 2 units, "Entrega en 16–22 días hábiles" in the checkout, paid as MG-2026-000019, confirmation and status "En importación". The purchase, its reception and "preparando" belong to F3c's next slice.
- L66. With the API down, a cached catalog keeps showing its last answer without a warning; only the server log tells.
- L67. Copy to settle before launch: product, cart and checkout say "te avisamos en cada paso" and the API sends no order email (#887). API PR #24 warns: do not sell on order in production before its next slice.
