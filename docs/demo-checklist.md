# Demo checklist: the buyer and the logistics partner

A walk-through for presenting the **Buyer** and **Logistics partner** journeys on a phone. The supplier and the
administrator appear only as *supporting actions* (marked **[support]**): an order cannot move without someone quoting
and shipping, so those steps are kept to one line each and are best prepared beforehand.

Nothing here has been run end to end against the live Railway server yet, so do a **dry run** first. The automated scripts in `backend/test/e2e` need a database connection and are not part of the GitHub checks.

## Before the day

| Do this | Why |
|---|---|
| On Railway, open the `sinolink-api` service, Variables, set `DEMO_PAYMENTS` to `true`, let it redeploy | No real payment gateway exists yet. In demo mode the payment is confirmed at once and no money moves. Set it back to `false` afterwards |
| Open `https://sinolink-api-production-6859fff2.up.railway.app/api/v1/health` a few minutes before | Confirms the API is up and the database answers |
| Charge the phone and keep it plugged in | |
| Install the one **SinoLink** app on the phone | Buyers and logistics partners use the same app; the role they register with decides the screens. For two roles on one phone, sign out and in again |

## Accounts

| Role | App | Notes |
|---|---|---|
| Buyer (individual or business) | SinoLink | Real email, you read the code from it |
| Logistics provider | SinoLink | Real email |
| **[support]** Supplier | SinoLink | Already approved before the demo |
| **[support]** Administrator | Admin site | Approves accounts and marks payouts paid |

## Set up the day before

**Buyer (SinoLink)**
1. Sign up. The list offers only *Buyer (individual)* and *Buyer (business)*. Enter the code from the email.
2. Complete the profile: name, country, a **photo**; a business buyer also gives the business name and optional tax number.
3. **Add a delivery address.** Checkout cannot start without one.
4. Settings: pick a **preferred currency** (new requests start in it). Optionally start **Verification** for the "Verified
   buyer" mark providers see.

**Logistics partner (same SinoLink app)**
1. Welcome screen: show the English / 中文 switch. Create account, choose *Logistics provider*, enter the code.
2. Complete the profile: business name, a **contact person**, **service lanes** (for example China → Uganda, matching
   the buyer's country), **transport modes** (Sea, Air), **typical transit times**, a photo.
3. Submit **Verification** (upload what the checklist asks for).
4. Check: after signing in, the logistics partner lands on **Requests, Jobs and Me**, and the buyer on **Home, Requests, Orders, Messages and Profile**. Same app, different screens by role.

**[support]** An administrator approves the logistics partner (and the supplier). A supplier account that is *Available*
exists. Only approved partners can quote.

## The demo

Keep one currency from the request to the freight (for example USD). A carrier quote in another currency cannot be
accepted.

### Part 1: the buyer (about 7 minutes)

| # | Do this | What the audience sees |
|---|---|---|
| 1 | **Home → New request.** Product, description, category, quantity, currency, destination, review. Show **Save as draft** (it keeps the request), open it from My requests, **Edit draft**, then **Submit request** | The request under My requests and in Recent requests on Home. Business buyers also see the bulk-order fields |
| 2 | **[support]** The supplier opens the request and sends a quotation | |
| 3 | Open the request, see the quotation, **Compare** if there are several, open it: itemised costs, validity countdown, supplier profile. **Accept** | An order is created and the buyer lands on checkout |
| 4 | Choose the delivery address, **MTN Mobile Money**, a number like `+256700000000`, **Pay now** | "Demo payment received. No money moved." The order is **Paid** and the money shows as held in escrow |
| 5 | Later, in **Orders**: the status and date filters, the status timeline and the shipment tracking | Every step with times |
| 6 | Order → show the **delivery code**, then **Confirm receipt** | Status Delivered |
| 7 | **Complete** the order, then **Rate**: stars for the supplier and a **second row for the logistics partner** | Escrow released |
| 8 | **Statements** → open the PDF receipt. Also show **Messages**, **Report an issue** and the notification bell | History, documents, support |

### Part 2: the logistics partner (about 6 minutes)

| # | Do this | What the audience sees |
|---|---|---|
| 1 | **[support]** After payment the supplier asks for a carrier on the paid order | |
| 2 | **Requests** tab: the shipment request appears. Open it: lane, mode, packages, weight, ready date. Notice there is **no buyer name or address** yet | A partner learns who and where only after being chosen |
| 3 | **Quote**: amount in the **order's currency**, transit days, a note. Show **withdraw** | The quote is sent |
| 4 | **[support]** The supplier accepts this quote | The freight is reserved from the supplier's share, so the buyer's total does not change |
| 5 | **Jobs** tab: the assigned shipment now shows the delivery address. Post **tracking updates** (picked up, in transit, arrived) with a place and a note, and a waybill photo | The buyer sees each step on the order |
| 6 | After the buyer completes: **Me → Earnings** | The freight under *Waiting to be paid* |
| 7 | **[support]** The administrator marks the partner's payout paid with a reference | |
| 8 | Earnings again | The payout under *Paid*, with the reference |
| 9 | **Me → Reputation** | The buyer's rating of the carrier counts toward the partner's score |

## If something goes wrong

| Symptom | Most likely cause | What to do |
|---|---|---|
| App sits on a spinner | The API is restarting or busy | Wait a minute, pull down to refresh; check the health address above |
| Pay now stays grey | No address, no method, or a number without a country code | Pick all three; number like `+256700000000` |
| Pay opens a blank "stub-gateway" page | `DEMO_PAYMENTS` is not `true` | Set it on Railway, wait for the redeploy |
| Partner sees no shipment request | Not approved, or lanes/modes do not match | Check **service lanes** and approval |
| Carrier quote cannot be accepted | Currency differs from the order, or freight exceeds the supplier's share | Re-quote in the order's currency, lower |
| Earnings stay empty after the order completes | Freight is paid out when the order is **Completed**, and shows as pending until finance marks it paid | Complete the order, refresh |
| Photo upload fails | Storage (R2) not reachable | Check the `S3_*` settings on Railway |
| Sign-in "paused for a while" | Too many wrong passwords | Wait about 15 minutes or reset the password |
| Nothing arrives when the app is closed | No background push, by decision | Open the app; the bell refreshes every minute |

## What to say honestly

- Payments are simulated until a payment provider is chosen. The ledger, escrow and payout steps are real.
- No push notification reaches a closed app (the owner chose to keep everything in Postgres). The in-app centre and
  email carry the news.
- An order uses one currency end to end; there is no conversion.
- A logistics partner is not paid if the order ends in a refund.

## Afterwards

Set `DEMO_PAYMENTS` back to `false`, and delete the demo accounts if you do not want them kept.
