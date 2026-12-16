# Job cost editing and removal acceptance

Date: 2026-10-25. Branch: `codex/services-inventory-pnl`.

Status: passed in Chrome with real private Google Sheets.

The run uses the existing private QA Sheet A (QA Services / QA-001) and checks the existing private QA Sheet B without editing it. Production workbooks are outside this run. Private workbook links, account details and record IDs are omitted from source control.

## Verified financial checkpoints

All amounts are SGD. Sheet A revenue stays S$250, confirmed product costs stay S$32, and the software operating expense stays S$18.

| Action | October job cost | October operating profit | Other month |
| --- | --- | --- | --- |
| Baseline | S$40 | S$160 | No cost |
| Edit labour to S$55 | S$55 | S$145 | No cost |
| Move incurred date to 30 September | S$0 | S$200 | September loss S$55 |
| Move date back to 25 October | S$55 | S$145 | September zero |
| Remove labour | S$0 | S$200 | Removed entry excluded |
| Restore labour | S$55 | S$145 | Same cost ID and job link |
| Reset original amount | S$40 | S$160 | Original final state |

At every checkpoint, eight filters worth S$96 remained in Sheet A, with no change to the receipt, confirmed sale or other business records. The complete Sheet B ledger matched its baseline: S$25 labour, S$5 operating expense, four valves worth S$60, S$160 revenue and S$115 profit.

## Interaction checks

- Changing the amount and cancelling restores the saved S$40 when the editor reopens.
- Zero amount is rejected before a save; correcting the field clears its validation error.
- Google access expired on the first edit attempt. The app showed the expiry, left the saved S$40 unchanged and retained the pending S$55 edit and job link. Top-bar reconnect recovered the same Sheet before the edit was saved.
- Costs remain linked to QA-001 after amount/date edits and restore.
- Removed costs disappear from the default list, remain available under Show removed, and survive a fresh load. Restore updates the existing cost rather than adding another cost.
- After the fix, removing a cost while its editor was open closed and reset that editor. Show removed offered the explicit Restore cost action.
- Restoring the original amount/date, switching to B and back, and reloading retained both reports and stock balances. Sheet B was also freshly reloaded in Google Sheets and its complete ledger still matched the baseline.

## Automated regression coverage

A new Google-shaped HTTP test follows the same financial lifecycle, including an incurred-date move to the previous month, zero-cost rejection, stale revision rejection, removal, fresh-client reload, idempotent removal retry, restore and resetting the original amount. Each step checks immutable stock and sale records, unchanged invoice/settings tables and a fully unchanged second workbook. The two books deliberately share a cost ID to verify writes are scoped to workbook ID as well.

The run found an interaction defect: removing a cost while its editor was open left a writable form for that removed cost. A successful removal now closes and resets the matching editor. Cost edits also retain the revision originally opened, reject stale changes after refresh, and require the explicit Restore action for removed records. A focused domain test checks these guards; the HTTP lifecycle uses the same expense-entry helper as the rendered editor.

This transport fixture complements the real Google browser run; no fault injection or stale competing edit is performed against the live QA Sheets. The existing one-stock-operator assumption remains.

All live checkpoints passed. Sheet A finished with the original active S$40 labour cost dated 25 October, the same job link, S$160 profit and eight filters worth S$96. Sheet B finished unchanged with S$115 profit and four valves worth S$60. Invoice history still showed the original paid QA-001 sale for S$250.

Validation: all 35 automated tests passed, the production build passed, and `git diff --check` was clean. The final browser warning/error log was empty. Changes remain on `codex/services-inventory-pnl`; main is unmerged.

Evidence is kept in the chat's existing `google-workflow/` visualization directory:

- `cost-edited-pnl.png`: S$55 labour and S$145 profit.
- `cost-removed-pnl.png`: persisted removal and S$200 profit.
- `cost-removed-stale-editor.png`: the editor defect before the fix.
- `cost-removed-editor-fixed.png`: closed editor and explicit Restore cost after the fix.
- `cost-final-restored.png`: final S$160 profit after switching back and reloading.
- `cost-lifecycle-results.json`: financial checkpoints and workbook-isolation comparisons, with private record IDs omitted.
