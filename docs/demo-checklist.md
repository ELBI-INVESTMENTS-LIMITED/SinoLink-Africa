# Demo checklist: one order from request to payout

A walk-through for presenting SinoLink Africa on a phone and the admin site. It follows one order through every role:
a buyer, a supplier, a logistics partner and finance. Nothing here has been run end to end against the live server yet,
so do the **dry run** first.

## Before the day

| Do this | Why |
|---|---|
| On Render, set `DEMO_PAYMENTS` to `true` on `sinolink-api` and let it redeploy | There is no real payment gateway yet. In demo mode the payment is confirmed at once, no money moves. Turn it back to `false` afterwards |
| Open `https://sinolink-api.onrender.com/api/v1/health` a few minutes before | The free plan sleeps when idle; the first request can take up to a minute |
| Charge the phone and keep it plugged in | Two apps are installed and the screen stays on |
| Have the admin site open and signed in, with your authenticator app at hand | You approve the demo accounts there |
| Start from a clean slate if you want (see the reset script) | Old test accounts and requests clutter the lists |

Install both apps: **SinoLink** (buyer) and **SinoLink Partner** (supplier and logistics). They sit side by side.

## The accounts

Use real email addresses you can open, because the verification code is emailed.

| Role | App | Name to use |
|---|---|---|
| Buyer (individual or business) | SinoLink | Amina, buyer |
| Supplier | SinoLink Partner | Lantern Works Ltd |
| Logistics provider | SinoLink Partner | Mombasa Freight |
| Finance | Admin site | you |

## 1. Set up the accounts (about 10 minutes, do this the day before)

1. **Partner app, welcome screen:** show the English / 中文 switch, then tap Create account.
2. **Register the supplier:** the role list shows only Sourcing agent, Supplier and Logistics provider. Choose Supplier,
   enter the email and a password, accept the terms, enter the code from the email.
3. **Complete the profile:** name, business name, country, **a photo** (the upload now works), languages (tick from the list),
   availability **Available**. A supplier that is *Away* gets no requests.
4. **Verification:** open Verification from the Me menu, upload what the checklist asks for (if the list is empty, just
   submit), then Submit.
5. **Register the logistics provider** the same way. In the profile add **service lanes** (for example China → Uganda, the
   destination you will use for the buyer) and the **transport modes** (Sea, Air), then submit verification.
6. **Buyer app:** register as Buyer (individual) or Buyer (business). The sign-up list shows only the two buyer types.
   Complete the profile, **add a delivery address** (checkout needs one), and optionally set a preferred currency in Settings.
7. **Admin site:** sign in with your authenticator code, open the **verification queue**, and **approve the supplier and the
   logistics provider**. Only approved partners receive requests or can quote.

Check: sign out and in again on the Partner app. Try signing the buyer in there: it should be refused with "This is a buyer
account. Please sign in with the SinoLink buyer app."

## 2. The live demo (about 10 minutes)

Keep every amount in **one currency** from request to freight (for example USD). A carrier quote in another currency
cannot be accepted.

| # | Who | Do this | What the audience sees |
|---|---|---|---|
| 1 | Buyer | Home → **New request**. Name the product, describe it, pick a category, set quantity, **currency**, destination country and city, review. Show **Save as draft** (it closes and keeps the request as a draft), open it from My requests, **Edit draft**, then **Submit request** | The request appears under My requests and on Home under Recent requests |
| 2 | Supplier | Open the **Requests inbox**, open the request (it is highlighted as new) | The buyer's country is shown, contact details stay private |
| 3 | Supplier | **Make a quotation**: unit price, quantity, validity. Totals and the platform fee are calculated for you. Send | Totals update live |
| 4 | Buyer | Open the request, see the quotation, **Compare** if there is more than one, open it and **Accept** | An order is created. The buyer lands on checkout |
| 5 | Buyer | Choose the delivery address, pick **MTN Mobile Money**, enter a number like `+256700000000`, tap **Pay now** | "Demo payment received. No money moved." The order becomes **Paid** and the money is shown as held in escrow |
| 6 | Supplier | Open the order → **Ask for a carrier**: origin China, destination the buyer's country, mode, packages, weight | The request goes to matching logistics partners |
| 7 | Logistics | **Requests** tab: the shipment appears (no buyer name or address yet). Open it and **quote**: amount in the order's currency, transit days | The partner sees the lane, not the order |
| 8 | Supplier | Open the order's carrier request, compare quotes, **Accept** one | Freight is reserved from the supplier's share. The partner is assigned and sees the delivery address |
| 9 | Supplier | **Mark as shipped** with a tracking number or a parcel photo | Evidence is required, and the buyer sees the timeline update |
| 10 | Logistics | **Jobs** tab: post tracking updates (picked up, in transit, arrived) with a place and note | The buyer sees every step with times |
| 11 | Buyer | Order → show the **delivery code**. Confirm receipt | Status Delivered |
| 12 | Buyer | **Complete** the order, then **Rate**: stars for the supplier and a second row for the logistics partner | Escrow is released: freight to the carrier, the rest to the supplier, the fee to the platform |
| 13 | Admin | **Payments → Payouts**: two pending payouts, one for the supplier and one labelled "(logistics partner)". Mark each paid with a reference | Finance closes the loop |
| 14 | Logistics | Me → **Earnings** | The freight shows as paid with the reference |
| 15 | Buyer | **Orders**: use the status and date filters. **Statements** → open the PDF receipt | History and receipt |

Optional extras if there is time: **Messages** (chat between buyer and supplier, with a photo), **Report an issue** to
show a dispute freezing the escrow, **Block / Report** inside a chat, the catalogue if `flag.catalogue` is switched on.

## If something goes wrong

| Symptom | Most likely cause | What to do |
|---|---|---|
| App sits on a spinner | Render is waking up | Wait a minute, pull down to refresh |
| Supplier gets no request | Not approved, set to Away, or not an Agent/Supplier | Approve in the admin site, set Available |
| "Choose a supported currency" on a quote | Wrong currency | Use one currency throughout |
| Carrier quote cannot be accepted | Currency differs from the order, or freight is more than the supplier's share | Re-quote in the order's currency, lower |
| Logistics partner sees no shipment | Lane or mode does not match, or not approved | Check service lanes in their profile |
| Pay now stays grey | No address, no method, or number without a country code | Pick all three; number like `+256700000000` |
| Pay opens a blank "stub-gateway" page | `DEMO_PAYMENTS` is not `true` | Set it on Render and wait for the redeploy |
| Photo upload fails | Storage (R2) not reachable | Check the `S3_*` settings on Render |
| Sign-in "paused for a while" | Too many wrong passwords | Wait 15 minutes or reset the password |
| Nothing arrives by notification | There is no background push, by decision | Open the app; the bell refreshes every minute |

## What to say honestly

- Payments are simulated until a payment provider is chosen. The ledger, escrow and payout steps are real.
- There is no push notification when the app is closed (the owner chose to keep everything in Postgres). The in-app
  centre and email carry the news.
- Amounts are not converted between currencies; one order uses one currency.
- A logistics partner is not paid if the order ends in a refund.

## Afterwards

- Set `DEMO_PAYMENTS` back to `false`.
- Delete the demo accounts with `reset-account.js` if you do not want them kept.
