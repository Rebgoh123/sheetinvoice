# Google Sheets workflow acceptance

Date: 2026-10-25. Branch: `codex/services-inventory-pnl`.

## Live status

**Passed against a real private Google Sheet.** Chrome completed the workflow at `http://localhost:4321` using the app's existing public browser configuration in ignored `.env.local`. A separate private workbook named `SheetInvoice workflow QA 2026-10-25` contains only QA records. Existing business workbooks were not modified. Main was not merged or deployed.

The first sign-in returned **Error 400: origin_mismatch**. At the user's request, `http://localhost:4321` was added to **Authorized JavaScript origins** on the existing Web application OAuth client, preserving both existing origins. This is an origin setting, not a redirect URI; `127.0.0.1` is a different origin. The in-app browser blocked the OAuth popup, so the live run used Chrome.

Google's explanation: [origin_mismatch](https://developers.google.com/identity/protocols/oauth2/javascript-implicit-flow#authorization-errors-origin-mismatch).

## Completed live scenario

All amounts below were observed in the app after real Sheet writes. Invoice and ledger rows were also inspected in Google Sheets. Reconfirmation appended revisions to the same job rather than adding a second sale.

| Step | Action | Verified result |
| --- | --- | --- |
| 1 | Connect Google; create the test workbook; set business name to QA Services | Private workbook connected; business profile saved |
| 2 | Add QA servicing: Service, price S$85 | No stock setting enabled |
| 3 | Add QA filter: Product, price S$30, stock tracking on | Zero stock until receipt |
| 4 | Add QA kit: Product, price S$20, stock tracking off, internal unit cost S$8 | No stock balance |
| 5 | Receive 10 filters at S$12 per unit | 10 on hand, S$120 inventory value, no P&L expense |
| 6 | Create an unpaid QA job with 2 services, 2 filters and 1 kit; save the invoice | Invoice S$250 in Sheet history; no revenue or stock issues before confirmation |
| 7 | Add S$40 direct labour linked to the job and S$18 software operating expense, dated this month | S$40 direct cost, S$18 operating expense; incurred costs count before revenue confirmation |
| 8 | Confirm the job for today | Revenue S$250; product costs S$32; total direct costs S$72; gross profit S$178; operating profit S$160; 8 filters/S$96 on hand |
| 9 | Repeat confirmation | One sale; same totals and stock |
| 10 | Refresh/reopen from the Sheet | Same catalogue, job costs, invoice and report; latest revisions survive a fresh load |
| 11 | Mark paid in Past transactions | Paid status changes; P&L and stock stay the same |
| 12 | Change filter quantity to 3; review updated confirmation | Revenue S$280; direct costs S$84; gross profit S$196; operating profit S$178; 7 filters/S$84 on hand |
| 13 | Try a quantity greater than the 10 available for this job | Confirmation blocked; existing stock/report stay unchanged |
| 14 | Reverse confirmation only for the QA goods being returned | Revenue/product costs removed; direct labour and operating expense remain; operating loss S$58; 10 filters/S$120 restored |
| 15 | Restore two-filter job and reconfirm | Original S$250 revenue and S$160 operating profit; 8 filters remain |
| 16 | Export monthly CSV and business JSON backup; inspect the Sheet's Business ledger | CSV matches the final report; JSON has 3 items, 1 stock receipt, 2 expenses and 1 active sale; ledger revisions and invoice rows are consistent |

The run used 2026-10-25 for earned/incurred dates. September showed zero totals. After session expiry, the app made the cached report read-only; reconnect restored the same Sheet and figures. Final October state: paid QA-001, S$250 revenue, S$32 product costs, S$40 other job costs, S$178 gross profit, S$18 operating expenses, S$160 operating profit, and 8 filters worth S$96. Save & preview PDF completed against the Sheet; the customer preview and text contain selling prices and total, without internal job costs.

## Automated transport coverage

`tests/sheets-workflow.test.mjs` runs the real `InvoiceSheets` request, create, load, save, confirmation and parser methods against a Google-shaped HTTP fixture. It covers the scenario through payment, quantity edit and reversal, with exact expected amounts; adding a five-column ledger to an old workbook; lost-response retry without duplicate stock; invoice conflict preventing partial confirmation; and unsuitable sharing blocking writes.

All **35 automated checks pass**, including the later [Sheet switching and reconnect acceptance](google-sheets-switching-test.md) and [job cost editing/removal acceptance](google-sheets-job-cost-test.md). Transport fault, conflict, legacy-schema and sharing cases use a **simulated HTTP transport**; the separate live runs verify normal Google authorization and Sheet round trips. Artificial network failures were not injected into the live workbooks.

## Design and interaction checks completed

- Same icon style on Invoice, History, Items, Costs and P&L.
- One shared Google Sheet connector above all tabs; connect/reconnect, refresh, workbook selection and connection management appear there once.
- Refresh loads the complete workbook while keeping the current tab selected. Invoice draft and record-save statuses remain beside the invoice.
- Existing fonts, colors, field styling, spacing and primary save-button treatment retained.
- Item/cost/stock field errors clear when corrected or reset, matching invoice validation.
- Hidden cost inputs are disabled when switching to a service or stock usage, so hidden invalid inputs cannot block submission.
- Refresh is permitted after repairing an invalid Sheet ledger; fatal schema state does not permanently trap the refresh control.
- 390 px navigation fits all five tabs; smaller widths retain keyboard navigation and active-tab visibility.

Screenshots and the resolved OAuth blocker evidence are kept locally under the chat's `google-workflow/` visualization directory. OAuth tokens, account details, API configuration values and private Sheet links are omitted from source control. Drive Picker, simultaneous operators and customer message delivery are outside this acceptance run.
