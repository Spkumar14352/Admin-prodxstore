# ProdXStore Admin — one admin for every product

Every product is paid through **pay.prodxstore.com**, which writes to your `pxs_` tables in Supabase. This admin reads and manages all of them in one place:

| Section | What it does |
|---|---|
| Dashboard | Money in, sales, order bumps, refunds, balance due, sales by product, where buyers came from, Meta real vs reported, a to-do list |
| Sales | Every payment (full, deposit, balance, bump), filters, search, CSV export, invoice and receipt, refund |
| Orders | Each order with paid and total, balance due, delivery email status |
| Delivery tracking | Did each buyer get the email? How many times did they download? When does the link expire? Resend |
| Products | Add or edit products, prices, MRP, deposit, images (upload), features, offers, live/hidden, copy buy link |
| Customers | Who bought what, repeat buyers, total spent, CSV |
| Ad spend | Meta spend vs real payments, ROAS by day, sales by campaign |
| Reviews | Approve, reject or hide, and feature on the home page |
| Messages | Contact form messages, reply by email, mark resolved |
| Subscribers | Newsletter list, CSV, remove |
| Offer banner | The bar at the top of prodxstore.com, with a live preview |
| Settings | Shows the active config and connection status |

It does everything the `/store` section of hq.prodxstore.com does, plus tracking, customers, ads and invoices.

## Files — you only edit `config.js`

```
prodxstore-admin/
├── index.html       page + styles      (don't edit)
├── app.js           app code           (don't edit)
├── config.js        ALL your details   ← edit this
├── vercel.json      hosting headers
└── supabase/functions/pxs-refund/      optional refund button
```

`config.js` is already filled in from your live Supabase project: URL, publishable key, every `pxs_` table and column, paise, `payment_env = live`, `is_admin()`, the image bucket and the review RPC.

## 1 — Try it (demo)
Set `mode: "demo"` and open `index.html`. You'll see sample data and nothing is saved. Set it back to `"live"`.

## 2 — Sign in
`auth.method: "google"` works like your HQ app. Sign in with the same Google account that has the admin role.
In Supabase → Authentication → URL Configuration → **Redirect URLs**, add:
```
https://admin.prodxstore.com/**
```
Another account says "not an admin"? Run this in the SQL editor:
```sql
insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'you@example.com';
```

## 3 — Put it live at admin.prodxstore.com
admin.prodxstore.com is your Vercel project **prodxstore-admin**. Right now it only redirects to hq.prodxstore.com/store. To replace it with this admin:

1. In Vercel → project **prodxstore-admin**, deploy this folder: drag and drop it, or `npx vercel --prod` from inside the folder.
2. Framework: **Other**. There's no build command.
3. The domain admin.prodxstore.com is already attached, so nothing changes in DNS.

Later, when you're happy, you can remove the `/store` section from HQ so there's only one admin.

## 4 — Day-to-day changes (config.js only)
| You want to… | Change |
|---|---|
| Hide a section | `sections.<name>: false` |
| Add your GSTIN or address to invoices | `invoice.gstin`, `invoice.address` |
| Count a new product as an order bump | `bumpProductNames` |
| A new payment status shows oddly | `statusMap` |
| Rename a payment type label | `kindLabels` |
| You renamed a column in Supabase | `tables.<table>.columns` |
| Add product categories | `tables.products.categories` |
| Change brand colour or refresh time | `brand.accent`, `ui.refreshSeconds` |

Products, prices, offers and the banner are **not** in config. You change them inside the admin and they go live on the store instantly.

## 5 — Meta ad spend
After each day, type the numbers from Ads Manager into `meta.entries`:
```js
entries: [ { date: "2026-12-09", spend: 1180, reported: 9 } ]   // spend in rupees
```
For automatic daily numbers later, create this table, fill it from n8n or Make, and set `meta.spendSource: "table"`:
```sql
create table public.pxs_ad_spend (date date primary key, spend_paise integer not null default 0, reported_purchases integer not null default 0);
alter table public.pxs_ad_spend enable row level security;
create policy "pxs ad spend admin" on public.pxs_ad_spend for all to authenticated
  using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
```

## 6 — Tracking where buyers come from (needed for Meta matching)
Your checkout (`supabase/functions/pxs-checkout`) currently saves Razorpay notes as `{ source, order_no, kind, product }`, with no UTM. Two small changes:

1. **pay.prodxstore.com page:** read `utm_source` and `utm_campaign` from the URL and send them with the checkout request.
2. **pxs-checkout function:** add them to the notes, for example `notes: { source: "prodxstore", order_no, kind, product, utm_source, utm_campaign }`.

Then tag every ad link: `https://pay.prodxstore.com/checkout/meta-ads-launch-kit?utm_source=facebook&utm_campaign=kit_launch_dec`.
The admin reads `raw.notes.utm_source`. To change that, edit `tracking` in config.

## 7 — Refund and resend buttons (optional)
These stay off until you set the URLs in `actions`, because they need server-side secrets.
```bash
supabase link --project-ref xjqbhktzhhivbpgnqwgm
supabase secrets set RAZORPAY_KEY_ID=rzp_live_xxx RAZORPAY_KEY_SECRET=xxxx ADMIN_ORIGIN=https://admin.prodxstore.com
supabase functions deploy pxs-refund
```
→ `refundEndpoint: "https://xjqbhktzhhivbpgnqwgm.supabase.co/functions/v1/pxs-refund"`

The function checks that the caller is an admin, takes the amount from the database, refunds at Razorpay, and marks the payment and order as refunded.
For **Resend**, point `resendEmailEndpoint` at whatever re-sends your delivery email.

## 8 — Order items and add-ons

Orders with an optional add-on (for example the Business Communication Template Kit with the Blueprint) are one payment with one row per product in `pxs_order_items`. HQ reads them, and `pxs_refunds`, with test orders excluded:

- **Dashboard:** add-on orders, attachment rate (add-on orders ÷ sales), add-on revenue (active add-on items, plus older separate bump payments), average order value (collected ÷ sales). *Collected* and *Refunded* count part refunds, such as one add-on refunded, from `pxs_refunds`. *By product* splits a combined payment into its items.
- **Orders / Delivery tracking / payment drawer:** each product with its price, delivery status (Delivered, Not delivered with the reason, Pending, Refunded) and download count. Item refunds are listed, and refunds that need review are flagged. Email status *Partial* means the email went out but at least one product is still waiting.
- Before migration `20261223_pxs_item_fulfillment` is applied there is no delivery-status column, so an item counts as delivered when its download link exists.

Test: `node tests/hq-items.mjs` (demo data, needs Playwright).

## Security
- ✅ In config.js: the Supabase URL and publishable key only. They're public by design.
- ❌ Never in config.js: Razorpay secret, `service_role` key, Meta tokens, email passwords.
- I checked your database rules: only admins can read or change orders, payments, downloads, messages, subscribers and review admin data, and only `live` payments. The admin page is only as safe as those rules, so keep them.
- Your GitHub repo `ai-muse-studio-27` is **public**. Consider making it private.
