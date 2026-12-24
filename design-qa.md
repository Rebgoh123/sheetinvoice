# SheetInvoice services, stock and P&L — visual QA

Review: 2026-10-24–25. Branch: `codex/services-inventory-pnl`.

final result: passed

## Job cost editing and removal follow-up — 2026-10-25

The existing private QA job's labour cost was edited from S$40 to S$55, moved between reporting months, removed, reloaded and restored. [Detailed acceptance notes](docs/google-sheets-job-cost-test.md) record the financial checkpoints and separation checks. Stock and every other Sheet A business record stayed unchanged; the complete Sheet B ledger matched its baseline at every checkpoint.

A P2 interaction issue was reproduced: removing the cost while its editor was open left a writable form that could restore the removed entry through Save. Successful removal now closes and resets that editor. Cost editing retains the revision originally opened, rejects a stale edit, and requires explicit restoration of removed costs. The post-fix live removal showed no editor or Save action, with the removed entry available through Show removed / Restore cost. Existing styles and layout remain the reference.

Evidence under `google-workflow/`: `cost-edited-pnl.png` shows S$145 profit after the S$55 edit; `cost-removed-pnl.png` shows S$200 after removal; `cost-removed-stale-editor.png` records the initial finding; `cost-removed-editor-fixed.png` shows the corrected state. Domain and HTTP tests cover the editor guards and financial lifecycle, including immutable stock, invoices and the second workbook. All 35 automated checks and the production build pass. Main remains unmerged.

## Sheet switching and reconnect follow-up — 2026-10-25

Two private QA Sheets were tested through the shared top connector, with different item lists, job costs, stock and P&L. [Detailed acceptance notes](docs/google-sheets-switching-test.md) record the live cases and amounts. Production workbooks were not selected. Main remains unmerged.

The run found a P2 interaction issue: rebuilding report rows could make cached/busy job buttons look enabled, although the save guard still rejected writes. Report rendering now reapplies disabled states. A fresh cached B session was checked before reconnecting, after switching months and during reconnect; its job buttons remain disabled. The top bar also now names the cached workbook, using the existing text/wrapping style. The connected layout is unchanged.

Evidence in `google-workflow/`: `switch-B-connected.png` shows the B workbook with S$160 revenue and S$115 profit; `switch-B-cached.png` shows its named reconnect target and disabled job actions. Final A captures verify the original S$250 revenue/S$160 profit after returning. Earlier visual comparisons below remain the layout reference. All 33 automated checks, build and whitespace validation pass.

## Universal Google Sheet connector — 2026-10-25

The connection controls now live once above the tab navigation. The shared bar shows the active workbook or device-only/reconnect state, with Connect/Reconnect, Refresh records and an expandable connection panel. Workbook selection, creation, opening, changing and disconnecting are available in that panel. The former invoice/history connection prompts and three business-screen connection blocks were removed. Invoice-specific draft and save statuses remain beside the invoice. Completing Sheet selection preserves the active tab unless business details are required.

**Reference:** the previous 390 px business-screen capture, `google-workflow/pnl-consistent-mobile.jpg`. **Current evidence:** `google-workflow/universal-connector-mobile.jpg`, `universal-connector-desktop.png` and `universal-comparison.jpg` in the existing visualization directory. The comparison uses matching device-only demonstration data, 390 CSS px per image, cropped to the first 844 px at 1:1. The connected desktop uses the private QA workbook and intentionally shows different totals.

The same fonts, icons, colors, borders and field/button treatments are retained. At 390 px all tabs and the four P&L totals remain visible, and the document has no horizontal overflow. The 320 px layout wraps connection actions without document overflow. The expandable panel uses a labelled button with `aria-expanded` and returns focus to that button when a selection closes the panel. Record/schema warnings remain visible globally even with the panel closed.

**Verification:** one connector and one refresh control across Invoice, History, Items, Costs, P&L and Settings; no page-level connection controls; the active Sheet remains the same while switching tabs. Global refresh completed against the real QA Sheet while preserving P&L selection and S$250 revenue/S$160 operating profit. Connection management expands/collapses without changing views. Device-only connection details and customer draft statuses remain distinct. All 30 automated checks, production build and whitespace checks pass. Temporary viewport overrides are reset. Main remains unmerged.

## Google Sheets acceptance and consistency follow-up — 2026-10-25

**Result: passed.** The real Google Sheets workflow and the updated business screens were verified on this branch. The earlier missing-OAuth test gap below is resolved for normal sign-in, private workbook creation, saves, refresh, session expiry/reconnect and round-trip loading. The full run and expected amounts are recorded in [Google Sheets workflow acceptance](docs/google-sheets-workflow-test.md). Main remains unmerged and unpublished.

**Visual reference:** the existing invoice design and the previous feature capture `inventory-pnl/pnl-mobile-fixed.jpg`. **Rendered result:** `http://localhost:4321/` and the 390 px local demonstration view at `http://127.0.0.1:4321/`. Evidence is under `/Users/rebecca.goh/.codex/visualizations/2026/10/24/01a16e49-7889-7273-801b-7bcf235e1aec/google-workflow/`.

| Evidence | State |
| --- | --- |
| `pnl-consistent-mobile.jpg` | 390 px wide; all five icon/text tabs fit; shared status and refresh/connect controls; four totals visible in the first 844 CSS px |
| `comparison.html` / `comparison.jpg` | Previous feature view and updated controls together, each 390 CSS px at 1:1, clipped to 844 px; matching local demonstration records |
| `live-before-confirmation.png` | Real Sheet records: no revenue before confirmation; S$58 incurred costs |
| `live-confirmation-review.png` | Real job review: S$250 revenue, S$32 product costs and two units issued |
| `live-pnl-final.png` | Rebuilt app after reconnect and reload: Sheet connected; S$250 revenue, S$72 direct costs, S$178 gross profit and S$160 operating profit |

**Comparison and fixes:** Items, Costs and P&L now use the existing Lucide icon treatment. Their shared record-status component consistently places Refresh records and Connect/Reconnect beside the storage explanation, with 44 px action targets. Primary stock submission matches other form saves. Device records, cached Sheet records and live Sheet saves have distinct wording; stale success feedback clears when a new write starts. The final combined comparison preserves typography, green/neutral colors, panel borders and spacing. The extra status actions intentionally increase the disconnected panel height; all four totals remain visible. The updated mobile capture has keyboard focus on P&L; that focus outline is excluded from visual drift. No product raster assets were introduced.

**Interaction corrections:** new form errors clear after correction/reset; hidden cost/reorder fields are disabled; stock usage cannot be blocked by a hidden invalid purchase cost. Invoice/Google operations disable conflicting business actions. Confirmation shows Saving… and cannot be cancelled during its write. Refresh remains available after a repaired ledger schema. These states were checked through the rendered forms and real Sheet writes.

**Live results:** service plus tracked/untracked products, stock receipt, linked labour, operating expense, invoice save, confirmation, repeated confirmation, paid status, reload, quantity edits, insufficient-stock rejection, reversal and reconfirmation all passed. Final stock is eight filters worth S$96. CSV and JSON backup contents match the report. The paid customer PDF generated successfully; its preview and text show selling prices and total, without internal costs. A different reporting month shows zero totals. Normal session expiry makes the cached report read-only; reconnect restores the same records.

**Validation:** all 30 automated checks, production build and whitespace checks passed. Added HTTP transport tests cover the complete financial workflow, legacy ledger creation, lost-response retry, invoice conflicts and sharing rejection; fault cases use a fixture rather than live fault injection. Source-controlled files omit private workbook links, account data and API configuration.

**Remaining scope limits:** Drive Picker, simultaneous stock operators, message delivery and a complete assistive-technology audit were not exercised. Google Sheets still requires one stock operator at a time. No actionable P0/P1/P2 visual findings remain in the reviewed states. Temporary viewport overrides are reset.

## Initial feature review — before live Google acceptance

This is acceptance of the local UI and accounting rules for the first version. The existing invoice visual language is the reference; Items, Costs and P&L are new screens with no supplied mockup. Main was not merged or published. The prior workflow review is retained below.

**Source visual truth:** `/Users/rebecca.goh/.codex/visualizations/2026/10/24/01a16e49-7889-7273-801b-7bcf235e1aec/sheetinvoice-workflow-review/implementation/01-mobile-draft.png` (390 × 844 JPEG pixels, 390 × 844 CSS viewport).

**Implementation URL:** `http://127.0.0.1:4321/`.

**Evidence directory:** `/Users/rebecca.goh/.codex/visualizations/2026/10/24/01a16e49-7889-7273-801b-7bcf235e1aec/inventory-pnl/`.

| Evidence | Pixels and state |
| --- | --- |
| `invoice-mobile.jpg` | 390 × 2275 full page; mixed confirmed service/product invoice, unpaid, device-only book |
| `items-desktop.jpg` | 1280 × 1415 full page; service and tracked product, 8 units and S$96 stock value |
| `costs-mobile.jpg` | 390 × 865 full page; linked S$40 labour and S$18 operating expense |
| `pnl-mobile.jpg` | 390 × 1732 initial full page; navigation and density finding |
| `pnl-mobile-fixed.jpg` | 390 × 1686 corrected full page; all five tabs and four totals visible within the first 844 CSS px |
| `pnl-small-mobile.jpg` | 320 × 1812 full page; 320 × 740 viewport, no document overflow; keyboard selection keeps P&L visible |
| `pnl-desktop-final.jpg` | 778 × 1457 full page at the app's default panel width; S$230 revenue, S$64 direct costs, S$166 gross profit, S$148 operating profit |
| `stock-validation-desktop.jpg` | 1280 × 1619 full page; insufficient-stock alert at top and unconfirmed edit state |
| `comparison.html` / `comparison.jpg` | Existing invoice and implementation together, plus initial/corrected P&L together; 390 CSS px per image, top 844 px cropped consistently |

Captures use one image pixel per CSS pixel; no density resampling. Full-page invoice capture includes the existing sticky action footer at its viewport position. Heading and totals differ intentionally because the current state is an edited confirmed job. Transient feedback in the initial P&L capture is excluded from spacing drift assessment. The 1:1 combined comparison makes labels, typography, borders and controls readable; no additional magnified region was necessary.

**Comparison history and fixes:**

- [P2, fixed] The initial 390 px P&L capture hid its selected tab beyond the visible navigation. Mobile uses the concise History label, and selection/resize keeps the active tab in view. The accessible name remains Past transactions. Post-fix evidence: `pnl-mobile-fixed.jpg`, `pnl-small-mobile.jpg` and the combined comparison.
- [P2, fixed] Long introductory copy pushed the dashboard totals down. The basis explanation now follows the four totals, while the date/storage basis stays clear above them. Post-fix evidence: `pnl-mobile-fixed.jpg` and `pnl-desktop-final.jpg`.
- [P2, fixed] Business validation appeared after the long invoice form. Alerts now precede the panel, and navigating to another view clears unrelated alerts/feedback. Editing a confirmed invoice clearly states that changes are not confirmed. Post-fix evidence: `stock-validation-desktop.jpg` and browser verification.
- [P2, fixed] A startup item-row rerender initially reset visible line totals to zero while the invoice total stayed correct. Startup now recomputes totals; the final invoice capture shows S$170 + S$60 = S$230.

**Required fidelity surfaces:**

- Typography: existing system font, weights, input sizes, small labels and heading hierarchy retained. Long descriptions wrap within their column. Monthly totals use tabular numerals; negative profit uses a minus sign and semantic red.
- Spacing/layout: existing panel, border and form spacing extended to two-column desktop forms and single-column phone forms. P&L cards use four columns at larger widths and two on phones. Document width equals 390 and 320 CSS px in the corresponding checks. Horizontal navigation at 320 px remains keyboard accessible.
- Colors/tokens: existing green/teal palette, neutral surfaces, borders, success feedback and error styling reused. No new theme or illustration system.
- Image/asset quality: existing vector icons retained; no raster assets or approximations added to the product. Screenshot comparisons show sharp controls at 1:1.
- Copy/content: device saves, Google saves, confirmations and downloaded files are distinct. Confirmation previews show revenue, internal product costs and stock quantity changes; returns/reversal explicitly describe restoring goods. Monthly basis includes unpaid confirmed jobs and incurred costs. Internal costs stay off invoices.

**Primary interactions verified in the browser:** creating services and tracked products; opening receipt of 10 filters at S$12; confirming two services plus one filter; repeating confirmation without duplicate stock/revenue; adding labour and operating costs; reload persistence; increasing the filter quantity to two (8 remaining); insufficient-stock rejection; reversal (revenue/product cost removed, incurred costs retained); reconfirming; switching to an empty month; opening a job; keyboard tab navigation at 320 px; CSV export contents; JSON backup contents; refusing import into a nonempty book. Only clearly labelled demo records were used locally.

**Validation:** 26 automated checks passed, including optional untracked product costs, rounding, frozen weighted costs, stale revisions, corrupted data, storage failure, legacy workbooks, atomic cloud confirmation planning and safe imports. Production build and whitespace checks passed. Browser error/warning log was empty at the final check.

**Residual test gap:** this local build has no Google OAuth configuration. Live Google authorization, network retries and round-trip writes were not exercised against a real Sheet; cloud request planning and batching were tested with stubs. The first version assumes one stock operator at a time because Google Sheets cannot atomically compare revisions across browsers. These limits are documented in the user guide (docs/guide.md); they are not claimed as live integration acceptance.

**Implementation checklist:** complete. No actionable P0/P1/P2 findings remain within the local review scope. Temporary viewport overrides were reset. Final dashboard tab retained for review.

---

# Prior invoice workflow review

Date: 2026-10-24

final result: passed

## Scope and intended changes

Implement the approved workflow audit in the existing application: distinguish device drafts, Google Sheet records and downloaded files; clarify completion actions; improve mobile access to the total/actions; simplify business setup; add persistent field errors and readable invoice details. The existing visual language and invoice file design remain the reference. This is a local UI acceptance result, not certification of live Google integration or full accessibility compliance.

## Source visual truth

All source captures are in:

`/Users/rebecca.goh/.codex/visualizations/2026/10/24/01a16e49-7889-7273-801b-7bcf235e1aec/sheetinvoice-workflow-review/`

- `07-mobile-invoice-form.png`: original 390 × 1385 full-page form, matching sample customer, items, total and PDF format.
- `04-invoice-filled.png`: original 1280 × 1012 desktop form.
- `05-pdf-preview.png`: original 1280 × 1685 preview.
- `06-mobile-preview-whatsapp.png`: original mobile preview/message layout.
- `02b-business-details-edited.png`: original business setup and persistence wording.

## Rendered implementation and comparison inputs

Local app: `http://127.0.0.1:4321/`

Implementation captures and comparison documents are in the source folder's `implementation/` directory:

- `01-mobile-draft.png`: 390 × 844 viewport, filled draft, PDF selected.
- `02-mobile-business.png`: expanded business section, optional message settings collapsed.
- Disconnected history and return-to-draft were verified through the live DOM; the temporary post-resize history image was rejected because it did not show the full screen.
- `04-mobile-validation.png`: persistent missing-customer error after focus moves away.
- `05-mobile-preview.png`: explicit file actions and Sheet record state.
- `06-mobile-download-status.png`: PDF download-started feedback, independent of Sheet save state.
- `07-mobile-whatsapp.png`: message and attachment instructions above the image.
- `08-mobile-text-invoice-fixed.png`: final 390 × 844 readable text invoice and table.
- `09-mobile-enlarged.png`: enlarged preview dialog.
- `10-small-mobile-draft.png`: 320 × 740 viewport; no document horizontal overflow; preview action bottom 728 px.
- `11-desktop-draft.png`: 1280 × 1136 full-page capture.
- `12-desktop-preview.png`: 1280 × 2237 full-page capture with text details expanded.
- `comparison-mobile.png` / `compare-mobile.html`: source and implementation in one comparison view, each 390 CSS px wide at 1:1. Original full-page image is clipped to the top 844 px. Capture density is one image pixel per CSS pixel; no resampling was needed.
- `comparison-desktop.png` / `compare-desktop.html`: both 1280 px source images displayed at the same 570 px width for overall composition. The original price field has focus, while the new form heading has focus; that focus-state difference is excluded from drift assessment.
- `comparison-table.png` / `compare-table.html`: the initial and corrected mobile text tables together at 1:1, with a small scroll-position difference explicitly recorded.

Screenshots preserve the browser-returned image bytes. The `.png` names follow the original audit naming; the browser encoded these captures as JPEG.

## Required fidelity surfaces

- **Fonts and typography:** existing system-font family, hierarchy, weights and invoice typefaces retained. Expanded status wording wraps at 320 px without hiding controls. Numeric table values remain on one line after the correction below.
- **Spacing and layout:** desktop card width, item grid, navigation and spacing remain consistent with the source. The mobile status label and sticky action footer deliberately change the initial viewport. The preview actions remain usable at 390 px; no document overflow was observed at 320 or 390 px.
- **Colors and tokens:** existing surface, text, accent, status, border and focus tokens retained. No new theme or asset palette was introduced. This was not a measured contrast audit.
- **Image quality:** the existing PDF/JPG renderer and invoice appearance are unchanged. Enlarged preview uses the existing generated preview image at a readable width within a scrollable dialog. No generated or replacement decorative assets were needed.
- **Copy and content:** visible labels distinguish local drafts, Sheet records and file downloads. Downloads announce only that the download started. Business defaults report their own persistence state. The absent local Google configuration is explained beside the unavailable actions.

## Comparison history and findings

1. **Initial implementation:** mobile actions and status labels were visible, but the new text invoice table broke `Qty` and `S$170.00` across lines. Severity: P2. Evidence: `08-mobile-text-invoice.png`.
2. **Correction:** numeric/header cells now keep their values intact. The containing region is keyboard-focusable and can scroll when necessary. Description text still wraps.
3. **Post-fix check:** inspected `08-mobile-text-invoice-fixed.png` and the combined `comparison-table.png`. The quantity header and monetary amounts stay intact. Finding resolved.
4. **Final comparison:** inspected combined mobile and desktop comparisons, plus enlarged preview, business setup, history, validation and text detail captures. No remaining actionable P0/P1/P2 findings in the reviewed UI states.

Focused evidence was necessary for status copy, fixed mobile actions and numeric table wrapping. These were inspected at 1:1 in the mobile comparisons and dedicated interaction captures; the reduced desktop comparison was used only for overall layout.

## Verification

- `npm test`: 8 tests passed. Covers device-only drafts, edits following a Sheet save, failed browser storage, reconnecting, completed cloud saves despite failed local storage, separate business/file outcomes, untouched drafts and unavailable Google saving.
- `npm run build`: passed.
- `node --check src/lib/invoice-client.mjs`: passed.
- `git diff --check`: passed.
- Browser: restored a remembered draft, changed PDF/JPG formats, generated both formats, triggered PDF and JPG downloads with distinct feedback, corrected a persistent validation error, used offline business setup, returned from history without resetting, opened text details, opened enlarged preview and dismissed it with Escape.
- Browser console warnings/errors: none reported in the inspected session.
- Temporary viewport overrides were reset after checking 390 × 844 and 320 × 740. Desktop captures used the normal 1280 px browser width.

## Limits and follow-up

- Public Google configuration is absent locally. Live consent, workbook selection, save/reconnect requests and saved-record management were not exercised. Tests verify the status decisions; they do not replace a live Google integration check.
- Native sharing, WhatsApp sending, multi-page export, a complete keyboard traversal, screen readers, printed output and exported-document accessibility were not fully tested.
- No new P3 visual polish is required for this pass. The next useful validation is the configured Google save → edit → save/reconnect lifecycle.

## Implementation checklist

- [x] Separate device, Sheet record and file statuses.
- [x] Handle post-save edits and failed device storage without false success messages.
- [x] Show visible download/share labels and attachment guidance.
- [x] Keep mobile total and actions reachable; expose connection text.
- [x] Simplify business setup and return to invoicing.
- [x] Add persistent field errors and optional-field labels.
- [x] Add enlarged and structured text invoice previews.
- [x] Verify local interactions and visual corrections.
