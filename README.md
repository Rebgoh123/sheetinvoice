# SheetInvoice

Free, open-source invoicing on phone and desktop, saved to your own private Google Sheet. No website account or backend.

**[Open SheetInvoice](https://rebgoh123.github.io/sheetinvoice/)**

## How it looks

| Create an invoice | Share or download it |
| :---: | :---: |
| <img src="docs/screenshots/create-invoice.png" alt="New invoice form with customer, items and total" width="380"> | <img src="docs/screenshots/invoice-preview.png" alt="Finished invoice with Share and Download buttons" width="380"> |
| **Track payments** | **See monthly profit** |
| <img src="docs/screenshots/past-transactions.png" alt="Past transactions with paid and unpaid invoices" width="380"> | <img src="docs/screenshots/profit-loss.png" alt="Monthly profit and loss report" width="380"> |

Sample records shown. It works on your phone too: [create an invoice](docs/screenshots/phone-invoice.png), [past transactions](docs/screenshots/phone-history.png).

## Get started

1. Choose **Connect Google Sheet** and create a private workbook.
2. Add your **Business details**.
3. Enter a customer and items, then **Save & preview PDF**.

You can also preview and download invoices without connecting Google.

## Your data

The app reads and saves your Sheet directly from your browser. No application backend receives or stores your records. Your draft and business details are also remembered in this browser, so take care on shared devices. See the [privacy notice](https://rebgoh123.github.io/sheetinvoice/privacy/).

Amounts are in SGD. Tax is not calculated.

## More

- [User guide](docs/guide.md): discounts, stock, costs, P&L, customising and limits
- [Run and host your own copy](docs/self-hosting.md): local setup, Google credentials, GitHub Pages and source guide

```sh
npm ci
cp .env.example .env
npm run dev
```

Requires Node.js 24+.

[MIT license](LICENSE)
