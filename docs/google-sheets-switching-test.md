# Google Sheet switching and reconnect acceptance

Date: 2026-10-25. Branch: `codex/services-inventory-pnl`.

**Status: passed against two real private Google Sheets in Chrome.** The run finished with Sheet A connected and its original records restored after refresh and reload.

Only private QA workbooks were used. Existing production workbooks were not selected or modified. Account details, private workbook links/IDs and authentication data are omitted from source control.

## Data used

| October 2026 record | Sheet A: workflow QA | Sheet B: switch QA B |
| --- | --- | --- |
| Business | QA Services | QA B Services |
| Items | Servicing, tracked filter, untracked kit | Inspection, tracked valve |
| Confirmed job | QA-001, paid | QA-B-001, unpaid |
| Revenue | S$250 | S$160 |
| Recorded product costs | S$32 | S$15 |
| Linked labour | S$40 | S$25 |
| Operating expense | S$18 | S$5 |
| Operating profit | S$160 | S$115 |
| Remaining tracked stock | 8 filters, S$96 | 4 valves, S$60 |

Sheet B started with empty item/cost/history lists and zero P&L. Its records were created through the application, including a stock receipt of five valves at S$15 each, one inspection at S$120 and one valve sold at S$40.

## Acceptance checks

- Cancel an unsaved invoice switch from the top bar: Sheet A, its draft note and original data remain selected; proceed with the switch and discard only the QA probe draft.
- Create Sheet B from the shared chooser: no A items, job costs or revenue appear in the empty book.
- Save and confirm B's distinct job. Inspect both real Google Sheets ledgers: A retains its original records; B contains only B records; the B labour entry points to B's own job ID.
- Open a fresh browser tab with no tab-scoped Google session. The cached B report remains associated with B, shows a warning, and cannot create/update business records. Reconnect from the top while P&L is selected: B's live data returns without switching views or changing totals.
- Switch B → A → B → A through **your Sheet's name → Change Sheet → Use this Sheet**. Check item lists, stock, cost lists, job links and P&L after each selection. Opening a job-cost editor offers only jobs from the selected book. Switching books closes the previous book's editor.
- Repeat a fresh-tab reconnect for A, then refresh and reload the final A report. Both QA workbooks remain separate.

## Fixes from this run

- Rebuilding P&L rows previously recreated enabled job buttons after the read-only/busy controls had been applied. The existing save guard already rejected writes, but the buttons looked usable. Each report render now reapplies disabled states, including after month and reversed-job filter changes.
- A cached connection previously showed only a generic reconnect message. The device draft now remembers the workbook name alongside its validated account/workbook identity, and the top bar names the reconnect target. Switching/resetting clears or replaces that name. Older drafts remain supported.

## Automated coverage and limits

The Google-shaped HTTP fixture now supports separate workbook IDs. Its new switching/reconnect case deliberately reuses item, expense and job IDs in both books to verify the workbook owns each record, then checks distinct stock, costs, invoices, reports and account/workbook cache keys across repeated loads and new clients. This is simulated transport coverage, separate from the live browser run above.

Two storage checks cover replacing the remembered Sheet identity and ignoring a name without a valid account/workbook, including compatibility with older drafts. All 33 automated checks and the production build pass.

Fresh-tab reconnect uses the app's normal Google sign-in path, without editing/extracting tokens or injecting an expired session. This run did not revoke account permissions, change sharing, inject live network failures or test simultaneous stock writes.

Evidence stays in the chat's existing `google-workflow/` visualization directory: `switch-B-connected.png`, `switch-B-cached.png`, `switch-A-returned.png` and `switch-A-final.png`. The final browser warning/error log was empty.
