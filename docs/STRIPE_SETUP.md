# Stripe setup for pivitlab

Pay-after-test billing is in the app and **off**. A deploy does not call Stripe, does not ask for a card, and does not change who can start a test until you set the variables below. Prices are not on the pivitlab homepage. Packages are on [heclr.com](https://heclr.com).

## Hiding billing

`PIVIT_BILLING_ENABLED` is the switch for every user-facing billing surface. Leave it unset, or set anything other than `true`, `1`, `yes` or `on`, and pivitlab hides plans, prices, the card step, Checkout and the billing portal. Starting a test does not ask for payment, including a second test and later ones. Checkout and portal routes answer 404 with “Billing is not available.” No billing email is sent to a customer, including a failed invoice or a close with no charge. The operator still gets the payment-failed note. Signals, Send to GA4 and dataLayer events are available on every test, including the first, with no Paid plan tick. Set `PIVIT_BILLING_ENABLED=true` to bring today’s billing behaviour back, including the first-test and Paid plan gates. `BILLING_ENABLED` still has to be `true`, with both Stripe secrets, before Checkout opens. The platform admin Billing page stays available either way. The code, the webhook, the plans and the database columns are not removed.

Use a [Stripe sandbox](https://docs.stripe.com/sandboxes) for the first pass. A sandbox is a separate test environment, not the live account and not the shared test mode. Do the live switch only after a sandbox payment has succeeded and a decline has failed cleanly. Do not put a live key in this repo.

The server uses stripe-node’s client (`new Stripe(key)`). It does not set a global API key.

## Railway variables

Set these on the web service. Leave them unset until the Dashboard checklist is done.

| Variable | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Restricted key, prefix `rk_`. Not a secret key (`sk_`). |
| `STRIPE_PUBLISHABLE_KEY` | Publishable key, prefix `pk_`. Hosted Checkout does not send it to the browser. Keep it with the other Stripe values. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for `https://pivitlab.com/api/stripe/webhook`. |
| `PIVIT_BILLING_ENABLED` | `true` to show billing again. Anything else, including unset, hides plans, prices and Checkout. | 
| `BILLING_ENABLED` | `true` to open the card step, once `PIVIT_BILLING_ENABLED` is also on. Anything else, including unset, leaves Checkout closed. |
| `VAT_TAX_RATE_ID` | Optional. A Stripe Tax Rate id (`txr_...`). When set, invoices use it. When unset, invoices have no VAT. |
| `BILLING_NOTIFY_EMAIL` | Where card-saved and payment-failed notes go. Defaults to `info@pivitlab.com`. |

Checkout stays closed until `BILLING_ENABLED` is on **and** both `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are set. If creating the Checkout session fails, the plan step shows **Request a quote** instead.

Migration **029** adds the Stripe customer id on the account and the per-test billing columns. It runs on boot, like the other migrations. Existing tests stay on status `none`. Migration **030** adds `app_settings`, which stores the last Stripe mode (`test` or `live`). Take a database backup before the deploy. See [BACKUPS.md](BACKUPS.md).

## Dashboard checklist

Work in the sandbox first, then repeat in live.

**Managed Payments.** Settings → Managed Payments. Turn the default off, in the sandbox and in live. A default that leaves Managed Payments on rejects Checkout `mode: setup` (`Invalid mode: setup`). The app also sends `managed_payments: { enabled: false }` on each session, so Checkout still opens if that Dashboard default is left on. Turn the default off anyway.

1. **Branding.** Settings → Branding. Name, icon, and colour so Checkout, the Customer Portal, and invoices say pivitlab. Statement descriptor: something the cardholder will recognise, within Stripe’s length limit.

2. **Invoices.** Settings → Billing → Invoices (or Subscriptions and emails, depending on the Dashboard layout).
   - Collection: charge automatically.
   - Smart Retries: on.
   - Email the customer when a payment fails. The email must include the hosted invoice link.
   - Send a reminder before you mark the invoice uncollectible.
   - The app also emails the hosted invoice link immediately on `invoice.payment_failed` and `invoice.payment_action_required`, and emails `BILLING_NOTIFY_EMAIL`.

3. **Customer Portal.** Settings → Billing → Customer portal.
   - Turn the portal on.
   - Allow **payment method update** only.
   - Do not allow the customer to cancel a subscription (there isn’t one), change plans, or see invoices they should not edit. pivitlab opens the portal with `flow_data.type` `payment_method_update`.

4. **Card account updater.** Settings → Billing → Automatic card updates (the card account updater). Turn it on so replaced cards arrive as `payment_method.automatically_updated`. The app stores the new brand, last four, and expiry.

5. **Webhook.** Developers → Webhooks → add endpoint  
   `https://pivitlab.com/api/stripe/webhook`  
   Listen to these events and no others:

   - `checkout.session.completed`
   - `checkout.session.expired`
   - `setup_intent.succeeded`
   - `setup_intent.setup_failed`
   - `payment_method.automatically_updated`
   - `invoice.finalized`
   - `invoice.paid`
   - `invoice.payment_failed`
   - `invoice.payment_action_required`
   - `invoice.updated`
   - `invoice.voided`
   - `charge.refunded`
   - `credit_note.created`

   Copy the signing secret into `STRIPE_WEBHOOK_SECRET`. The route checks the signature on the raw body and ignores a duplicate event id.

6. **Restricted key.** Developers → API keys → Create restricted key. Give it only:

   - Customers: Write
   - Checkout Sessions: Write
   - Setup Intents: Write
   - Payment Methods: Write
   - Invoices: Write
   - Invoice items: Write (if it is listed separately from Invoices)
   - Customer portal: Write (Billing portal sessions)

   Credit notes and charges are read from the webhook payload, so those resources do not need Write. If a call returns 403, add the permission that call names, and nothing broader. Put the `rk_` key in `STRIPE_SECRET_KEY`. Roll it if it is ever pasted into a chat or a log.

   Prefer an [access policy](https://docs.stripe.com/keys.md#access-policies) that limits the key to Railway’s outbound addresses if you have a stable egress list. Railway Hobby does not publish a single address, so a policy may have to wait.

7. **VAT.** When pivitlab is VAT-registered, create one Tax Rate in the Dashboard (exclusive, 20% or the rate that applies, inclusive off). Copy its id into `VAT_TAX_RATE_ID`. Until that variable is set, invoices are raised with no tax. This does **not** turn on Stripe Tax (`automatic_tax`). A tax rate id with no registration still adds the rate you created; it does not decide the rate from the customer’s country.

## Moving from sandbox to live

Do this in the live Stripe account. Live settings are separate from the sandbox, so the checklist above has to be repeated there. The clean-up below runs on the next deploy. There is no script to run on Railway.

1. Activate the account. Set the statement descriptor to a name the cardholder will recognise.
2. Settings → Managed Payments. Turn the default off. Settings → Payment methods: Cards and Link enabled. Checkout still sends `allowed_payment_method_types: ['card', 'link']` and `managed_payments: { enabled: false }`.
3. Branding: name, icon, and colour on Checkout, the Customer Portal, and invoices.
4. Smart Retries on. Email the customer when a payment fails, and include the hosted invoice link.
5. Customer Portal on, with payment method update only.
6. Create a restricted key with the same permissions as the sandbox key (the list in the Dashboard checklist). The prefix is `rk_live_`. Put it in `STRIPE_SECRET_KEY`.
7. Add a live webhook endpoint `https://pivitlab.com/api/stripe/webhook` with the same events as the sandbox endpoint. Copy its new signing secret into `STRIPE_WEBHOOK_SECRET`. The sandbox `whsec_` will not verify live events.
8. On Railway, swap these three together: `STRIPE_SECRET_KEY` (`rk_live_...`), `STRIPE_PUBLISHABLE_KEY` (`pk_live_...`), and `STRIPE_WEBHOOK_SECRET`. Leave `BILLING_ENABLED=true`.
9. Deploy. On boot the server reads the secret-key prefix (`sk_test_` / `rk_test_` is test, `sk_live_` / `rk_live_` is live). If that mode differs from the mode stored last time, or nothing is stored and the key is live while sandbox ids are still in the database, it clears those ids in one transaction and stores the new mode. The log line is `[billing] Stripe mode changed test -> live: cleared N customers, M tests`. No key, or a key whose prefix is not one of those four, leaves every row as it is.
10. Smoke test with a real card, then **Close without charge**, so nothing is taken. The Billing page should show the new card, then the closed row.

What that clean-up does:

| Before | After |
| --- | --- |
| Account `stripe_customer_id` | Cleared. |
| `none`, including the first free test | Unchanged. The free-test rule is not touched. |
| `awaiting_card` | `none`. Checkout session id cleared. Plan, quoted price, country, and postcode stay, so Plan and card shows again. |
| `card_on_file` | `none`. Payment method id and card brand, last four, and expiry cleared. Plan and quoted price stay. |
| `invoiced`, `paid`, `payment_failed`, `closed_no_charge` | Status stays, so Billing still shows that history. Stripe invoice id, payment method id, checkout session id, and card fields are cleared. Close reason and timestamps stay. |
| Processed webhook event ids | Deleted. They belong to the previous mode. |

`awaiting_card` and `card_on_file` become `none`, so Billing does not offer **Create invoice** for a sandbox card. `invoiced` and `payment_failed` keep their labels. **Create invoice** stays hidden because the payment method id is gone. **Close without charge** remains on those two. It does not call Stripe, because the invoice id is gone, and it still records the close and emails the customer that nothing is due. `paid` and `closed_no_charge` stay as they are, with no card shown. Refund and credit-note rows in `billing_adjustments` are kept. They are not sent to Stripe.

A later boot with the same key does nothing. If Stripe still answers `resource_missing` (`No such customer`) for a stored customer, saving a card clears that id and creates a new customer. Creating an invoice, or opening the card portal, clears the id and shows an error telling you to save a card again.

## What the customer does

The first live test on an account stays free. No card. Demo tests are unchanged.

The next test shows **Plan and card** on the experiment. They choose Getting going (from £119 excl. VAT) or Going places (from £229 excl. VAT), tick the consent line, and enter a billing country and postcode. Checkout is `mode=setup`, currency `gbp`, and limited to card and Link (`allowed_payment_method_types: ['card', 'link']`). The card is checked, not charged. Setup mode already saves it for a later off-session invoice. The test can go live as soon as the card is on file.

The charge happens when a platform admin opens **Billing**, confirms the amount (the quoted price is filled in), and chooses **Create invoice**. The invoice is `charge_automatically` with `auto_advance`. The line reads like `Getting going — Homepage headline`. Metadata is `test_id`, `plan`, and `quoted_price` (pounds, excl. VAT, two decimals). The idempotency key is `invoice:{testId}` the first time. After a void, a replacement uses `invoice:{testId}:{previousInvoiceId}` so Stripe does not replay the voided invoice.

**Close without charge** asks for a reason, voids an open invoice, detaches the card, sets the status to `closed_no_charge`, and emails the customer that nothing is due.

**Update card** on the plan step opens the Customer Portal for that account only.

If billing is off, the keys are missing, or Checkout cannot be created, the same step offers **Request a quote**. The link is `mailto:info@pivitlab.com` with the subject `Quote request: <Plan> (from £X excl. VAT)` and a body that includes the plan, the price, the agency name, the signed-in email, and the site when pivitlab knows it. Homepage plan buttons stay as they are.

Billing in the sidebar is for a platform admin only (the pivitlab owner). An agency Owner does not see it. A card that expires within 30 days is marked on that list.

## Test cards

In the sandbox, use any future expiry, any three-digit CVC, and any postcode.

| Card | What it does |
| --- | --- |
| `4242 4242 4242 4242` | Saves successfully. No 3D Secure. |
| `4000 0025 0000 3155` | Requires 3D Secure. Complete the test challenge. The card is saved only after authentication. |
| `4000 0000 0000 3220` | 3D Secure is required and the challenge fails if you choose to fail it. |
| `4000 0000 0000 0002` | The card is declined when it is saved. |
| `4000 0000 0000 9995` | Declined for insufficient funds. |
| `4000 0000 0000 0341` | Saves, then the later off-session invoice charge fails. Use this to check the failure email and the hosted invoice link. |

After a successful `4242` card, open Billing, create the invoice for the quoted amount, and confirm the status moves to invoiced and then paid. With `0341`, confirm the customer email contains the hosted invoice link and that `BILLING_NOTIFY_EMAIL` gets a note. Expired Checkout sessions (wait, or remove the session in the Dashboard) should leave the test as a draft and send one reminder with a new card link.

A declined card on Checkout should not mark the test `card_on_file`, and Start should stay blocked while billing is on.
