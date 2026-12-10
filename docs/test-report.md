# Test report: new features (buyer and logistics partner)

**Build under test:** the single SinoLink app (`africa.sinolink.app`) built from `main`, against `https://sinolink-api.onrender.com`.
**Tester:** _______  **Date:** _______  **Phone:** Samsung Galaxy S10

How to fill it in: for each row write **Pass**, **Fail** or **Skipped** in *Result*, and for a failure the exact message
shown on screen. Claude turns this into the final report.

## A. Buyer

| ID | Feature | Steps | Expected | Result | Notes |
|---|---|---|---|---|---|
| A1 | One app, all roles | Open the app → Create account | All five roles are offered (both buyer types, agent, supplier, logistics) | | |
| A2 | Welcome screen | Look at the welcome screen; tap 中文 then English | Logo has no box, language switch works, no DEBUG ribbon | | |
| A3 | App icon | Look at the home screen / app drawer | The emblem from the logo | | |
| A4 | Sign up and verify | Register as Buyer (individual), enter the emailed code | Account verified, profile screen opens | | |
| A5 | Country list | Profile → Country dropdown | The list is filled (China, African countries) | | |
| A6 | Profile photo | Profile → Change photo, pick a JPG/PNG under 5 MB | The photo appears and stays after reopening | | |
| A7 | Languages | Profile → Languages | A checklist opens; chosen languages show | | |
| A8 | Delivery address | Profile → Addresses → add one | Saved and marked default | | |
| A9 | Preferred currency | Settings → Currency, pick one | New request starts in that currency | | |
| A10 | Create a request | New request, all four steps, submit | Request is created and appears in My requests and in Home → Recent requests | | |
| A11 | Save and edit a draft | New request → on the review step tap Save as draft; open it from My requests → Edit draft | Draft keeps what was typed, amounts shown correctly; submitting works | | |
| A12 | Business buyer fields | Register as Buyer (business); New request, step 2 | Bulk-order fields appear (unit price, trade terms, quality, packaging); business name and tax ID in the profile | | |
| A13 | Sign-in lock | Enter a wrong password 6 times | A message that sign-in is paused; the right password works after the wait | | |
| A14 | Quotation | (supplier quotes) open the request, open the quotation, Compare if several | Itemised totals, validity countdown, Accept / Reject / Request changes | | |
| A15 | Checkout | Accept → choose address, MTN/Airtel/M-Pesa, enter `+256700000000`, Pay now | Pay stays grey until all three are given; with `DEMO_PAYMENTS=true` "Demo payment received", order becomes Paid | | |
| A16 | Orders filters | Orders → status pills and date pills | The list narrows correctly; empty result says "No orders match" | | |
| A17 | Order timeline and tracking | Open the order after shipping | Timeline and tracking events with times | | |
| A18 | Delivery and completion | Show delivery code, Confirm receipt, Complete | Status moves to Delivered then Completed | | |
| A19 | Rating | After completion, Rate | Stars for the supplier and a second row for the logistics partner (only if one was used) | | |
| A20 | Receipt and statements | Profile → Statements → open the PDF | PDF opens with reference, parties and amounts | | |
| A21 | Messages | Chat with the supplier, send a photo; long-press a message → Report; menu → Block | Messages arrive; report and block work | | |
| A22 | Notifications | Bell icon after an event | New item listed; bell count refreshes within a minute while the app is open | | |
| A23 | Buyer verification | Profile → Verification, upload the document | Case is submitted; after admin approval a Verified buyer mark shows to suppliers | | |

## B. Logistics partner

| ID | Feature | Steps | Expected | Result | Notes |
|---|---|---|---|---|---|
| B1 | Register and role view | Register as Logistics provider, sign in | Tabs are Requests, Jobs and Me (not the buyer's tabs) | | |
| B2 | Profile | Add contact person, service lanes (China → buyer's country), transport modes, transit times | Saved; lanes show as chips | | |
| B3 | Verification | Me → Verification, submit; admin approves | Status Approved | | |
| B4 | Shipment request appears | (supplier asks for a carrier) Requests tab | The request shows lane, mode, packages, weight; no buyer name or address | | |
| B5 | Quote | Open it → quote in the order's currency | Quote saved; withdrawing works | | |
| B6 | Wrong currency | Quote in a different currency | Supplier cannot accept it, with a clear message | | |
| B7 | Assignment | (supplier accepts your quote) Jobs tab | The job appears with the delivery address | | |
| B8 | Tracking updates | Jobs → post picked up / in transit / arrived with a place and note | The buyer sees each step on the order | | |
| B9 | Earnings pending | After the buyer completes: Me → Earnings | Freight shown under "Waiting to be paid" | | |
| B10 | Earnings paid | Admin marks the payout paid with a reference; reopen Earnings | Shown under "Paid" with the reference | | |
| B11 | Reputation | Me → Reputation after the buyer rated | The carrier rating counts | | |

## C. Across the system

| ID | Feature | Steps | Expected | Result | Notes |
|---|---|---|---|---|---|
| C1 | Admin payouts | Admin → Payments → Payouts | Two payouts for the order, one labelled "(logistics partner)" | | |
| C2 | Escrow split | Compare the amounts | Provider share + freight + platform fee equals what the buyer paid | | |
| C3 | Server wake-up | First request after idle | Works within about a minute, no crash | | |
| C4 | Uploads | Profile photo, verification document, tracking photo | All succeed | | |

## D. Sourcing agent and messaging (new)

| ID | Feature | Steps | Expected | Result | Notes |
|---|---|---|---|---|---|
| D1 | Agent verification list | Register as Agent, Me → Verification | Government ID, selfie holding ID, payout proof required; business licence optional; names read in Chinese when the language is Chinese | | |
| D2 | Agent categories | Me → Profile → "Product categories you source", choose some, save | Saved; a buyer sees them as chips on the agent's public page | | |
| D3 | Routing by category | Buyer files a request in a category the agent did not choose | The agent does not receive it; an agent who chose it, or none, does | | |
| D4 | Contact flag | In a chat send "call me on +256 772 123 456" | Message is delivered; the sender sees "Keep the deal on SinoLink"; the other person sees nothing extra | | |
| D5 | Admin reads a conversation | Admin → Disputes → a dispute → View conversation, enter a reason | Messages shown with the flag chip; the reason appears in the audit trail | | |
| D6 | Block during an order | Try Block in a chat where an order is still in progress | Refused with a clear message; Report still works | | |
| D7 | Attachment size | Send a picture between 5 and 10 MB | Delivered; over 10 MB is refused with a message | | |
| D8 | Several attachments | In a chat tap the paperclip and pick a picture and a PDF together | One message with both; the PDF shows as a tile that opens it; six files are refused with a message | | |
| D9 | Typing | Type in a chat on one phone while the other has it open | "typing…" appears under the name for a few seconds | | |
| D10 | Destinations | Agent: Me → Profile → "Countries you ship to", choose only Kenya; buyer files a request for Uganda | That agent does not receive it | | |
| D11 | Supplier verification | Register as Supplier, Me → Verification | Business licence, legal representative ID, premises photos and company bank proof are required | | |

## E. Housekeeping and privacy (new)

| ID | Feature | Steps | Expected | Result | Notes |
|---|---|---|---|---|---|
| E1 | Download my data | Settings → Download my data | A JSON file opens with profile, addresses, requests, orders, messages; no password or secret in it | | |
| E2 | Delete blocked | With an order still in progress: Settings → Delete my account, enter the password | Refused with "You still have an order or dispute in progress"; still signed in | | |
| E3 | Delete | With no live orders: delete the account | Signed out; the email can no longer sign in and can register again; admin Users shows "Deleted user" | | |
| E4 | Exceptions page | Admin (Super or Finance) → Exceptions | Page opens; "Nothing needs attention" while the gateway is the stub | | |
| E5 | Exchange rates | Set FX_RATES_URL on Render, wait a day (or restart and wait a minute) | Master data → FX rates shows new rows with source AUTO | | |

## Summary (filled in after testing)

| | Count |
|---|---|
| Pass | |
| Fail | |
| Skipped | |

**Failures and fixes:** _to be written by Claude from the notes above._

**Known limits (not failures):** payments are simulated; no push when the app is closed; no currency conversion; a
logistics partner is not paid if an order ends in a refund.
