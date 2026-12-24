# User guide

[Back to README](../README.md)

## Get started

1. Use **Connect Google Sheet** at the top, then select an existing SheetInvoice workbook or create a private one. Other spreadsheet layouts are not supported.
2. Add your **Business details** and choose **Save & start invoicing**.
3. Enter a customer and items, optionally choose **Add discount** below an item to enter a fixed **Discount (SGD)**, then **Save to Sheet** or **Save & preview PDF/JPG**. Each discount is deducted once from that line’s quantity × unit price and cannot exceed that line’s amount. Saved invoices, exports and confirmed P&L revenue use the discounted total. New invoices are unpaid. Use **Past transactions** to preview, edit, mark paid or delete saved records. **Total paid** there shows the amount paid overall, per month and per customer; choose a customer to see only their payments. Months follow each invoice’s **Paid on** date, which defaults to today when you mark it paid; edit the invoice to change it. Older paid invoices without one use the date they were marked paid, or the invoice date if they were first saved as paid.

You can also **Preview PDF/JPG** without connecting Google. **Draft saved on this device** means the current draft is remembered in this browser; **Invoice record saved to your Google Sheet** confirms a Sheet save. Downloading a file is separate from saving a record, and downloaded-only invoices do not appear in Past transactions.

The preview groups the filename, payment status, PDF/JPG selector and labelled Share/Download actions. Sharing uses your device's available share options; downloading works without file sharing support. Open the WhatsApp section to send a message and attach the downloaded invoice file. Longer invoices produce one PDF or separate JPG pages. Enlarge the preview to read it, or open **Invoice details as text**.

The shared Google Sheet bar stays above every tab. It shows the active workbook and provides **Refresh records** and **Manage connection** for opening, changing or disconnecting the Sheet. Cached records name their Sheet before reconnecting. Items, stock, job costs and P&L belong to the selected workbook. Your draft and invoice save statuses remain beside the invoice.

Your draft is remembered on this device. When Google access expires, **Reconnect** reloads the same Sheet without repeating setup. Refresh restores a valid connection; browser-only access lasts up to one hour, and Google may require sign-in again.

**Reset** starts a fresh draft with Undo. **Close** cancels unsaved transaction edits. **Change Sheet** and **Disconnect** are under **Manage connection** in the top bar. **Clear this device’s data** is at the bottom of Settings.

## Services, products, costs and P&L (first version)

1. In **Services & products**, create a **Service** or **Product**. Services do not use inventory. Products can optionally track stock; untracked products can have an internal unit cost. Typed invoice lines count as services. Existing **Saved items** are still available as quick taps on the invoice. The **Services & products** tab also offers to import them as services.
2. For tracked products, **Receive stock** with quantity, purchase cost per unit and a reference. Use this for opening stock too. **Stock used / lost** records material usage or write-offs at the moving weighted-average cost. Enter stock transactions in date order; backdated movements that would change earlier costing are rejected.
3. Tap saved services and products on the invoice to add them (tap again for one more). Under **Stock, job costs & P&L**, choose the date the sale/job was earned and **Confirm sale / job**. Review the revenue and stock issues before confirming. Saving, previewing, downloading and marking paid do not confirm a job.
4. In **Costs**, record incurred direct job costs (optionally linked to a job) or operating expenses. Edit, remove and restore costs as needed. Record tracked stock purchases in Services & products rather than expensing them again here.
5. **P&L** shows monthly revenue, direct costs, gross profit, operating expenses and operating profit/loss, plus confirmed jobs, cost categories and CSV export. Revenue follows confirmed earned dates, including unpaid invoices; costs follow incurred dates. It is an SGD management report before tax and financing costs, with no automatic tax, interest or depreciation calculation.

Confirmations have stable IDs: retrying or updating one does not create a second sale. Updating quantities adjusts the stock difference; existing cost snapshots stay frozen and extra units use the current inventory average. **Reverse confirmation** removes the sale from P&L and restores its stock at the original cost. Use it only when goods are actually back on hand. Separately incurred job costs remain. Deleting an invoice does not silently reverse a confirmed job.

Editing or removing a cost updates P&L for its incurred month while keeping stock quantities and confirmed product costs intact. **Show removed → Restore cost** recovers the same cost and job link. Removal closes that cost's editor; a stale edit cannot silently restore it.

Unsold stock receipts are inventory assets, not P&L expenses. Tracked product costs become expenses on confirmation or recorded stock usage. Nontracked products with no unit cost are flagged in the report; verify their cost is covered by a separate direct cost. Internal costs do not appear on customer invoices. Quantities are whole units; no multi-location stock, purchase orders, returns ledger, tax, multi-currency or accounting close in this version.

With a connected Sheet, all new business records append revisions to an optional **Business ledger** tab. It is created automatically on the first business save in older workbooks. Keep its headings and JSON intact. Cloud confirmation saves the invoice and sale/stock snapshot in one batch. Invoice history remains in the original tabs; the Saved items Quantity column is never treated as stock.

Without a Sheet, the business book is saved in this browser. Confirmed jobs can be reopened from P&L; **Past transactions** remains Google invoice history. Use **Items → Export business backup** regularly. Connecting a Sheet keeps device records separate; **Import device records** explicitly copies them into an empty Sheet business ledger. JSON backups can also be imported into an empty book. A cached Sheet book becomes read-only after disconnection/expiry until reconnected. Clearing device data also clears device-only books and cached Sheet business records.

Use one operator at a time for stock. Google Sheets offers no atomic compare-and-swap across browsers: fresh reads and revision checks detect stale edits, but simultaneous saves from separate devices can race. Export a backup before large changes. Business books support up to 5,000 current records, 9,999 ledger revisions and a 4 MB local backup/cache.

## Customise

Each workbook has its own settings. Keep tab names, column headings, setting keys and the `schema` row intact. After editing design directly in Sheets, choose **Refresh records**.

| What | Where |
| --- | --- |
| Business name, contact/registration labels, payment details and review link | **Settings → Business details**, or the Sheet's **Settings** tab |
| Starting invoice number, e.g. `INV-0001` | **Business details → More business details → Start invoice numbers at**. Keep Sheet values as plain text for leading zeros. Leave blank to continue from the last invoice, e.g. `INV-0041` → `INV-0042`; automatic date-based numbers are used until you enter one of your own. If your Google connection has expired, new invoices get a date-based number until you reconnect, so a number already in the Sheet is not reused. |
| Separate numbers for each customer | **Business details → More business details → Number each customer separately**, or `Per customer` beside **Invoice numbering** in the Sheet's **Settings** tab. Off by default. Give each customer's first invoice its own prefix, e.g. `ACME-001`; choosing that saved customer then continues their numbers. |
| Reusable services and products | **Services & products** tab in the app. Stored in the Sheet's **Business ledger** tab. |
| Colours and alignment | **Invoice design** tab: dark `#RRGGBB` colours and `left`, `center` or `right` alignment |
| Signature | **More business details**: initials/name or upload a PNG, JPG or WebP. Images are resized locally and stored in your Sheet; pasted Sheet-cell pictures are not imported. |

Previews automatically use the latest business details, labels and signature from the Sheet. Unsaved Business details edits take precedence. Saved invoices retain their design; **Apply design to current invoice**, then save, to restyle one. Older workbooks can add an Invoice design tab through Settings.

Write a complete **WhatsApp message template** in Business details, using the field buttons or placeholders:

```text
Hi {customer_name},
Your invoice {invoice_number} for {total} is ready.
Thank you, {business_name}.
```

Other fields: `{invoice_date}`, `{payment_status}`, `{service_address}`, `{items}`, `{payment_instructions}`, `{review_link}`, `{invoice_summary}`. Leave the template blank for the standard message. Custom messages include payment/review details only where you insert them. Templates are plain text, up to 3,000 characters, and do not appear on the invoice.

## Privacy and limits

**The app reads and saves your chosen Sheet directly from your browser. No application backend receives or stores records or generated files.** Keep the Sheet Restricted, shared only with individual Editors; public, published, domain and group sharing are refused.

- Device storage remembers the current draft, business defaults, design, account/Sheet identifiers and business books (including confirmed job/customer snapshots, stock values and costs). Anyone using the same browser profile can see this data. A short-lived access token uses tab session storage, readable by scripts on the same website origin. The full Google invoice history and generated files remain in memory.
- **Disconnect** or **Clear this device’s data** removes remembered data without deleting saved Sheet records. Device storage is not a backup. Deleting a transaction adds a deletion revision; earlier Sheet rows remain for recovery and numbering.
- No analytics, ads or paid tier. Google receives API traffic; the static host may log ordinary page requests. See the [full privacy notice](https://rebgoh123.github.io/sheetinvoice/privacy/); forks should update it for their deployment.
- SGD and Singapore date/phone defaults; up to 40 invoice lines; 100 rows are read from an older Saved items tab. No tax, deposits or percentage discounts. Archive to a new workbook before 10,000 rows per tab.
- Invoice numbering is not reserved across devices. Conflict checks protect saved revisions, but avoid editing the same invoice simultaneously; customer updates are last-write-wins.
