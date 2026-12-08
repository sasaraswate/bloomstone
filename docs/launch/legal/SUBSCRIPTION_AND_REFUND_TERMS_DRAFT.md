# Subscription, cancellation and refund terms (DRAFT for legal review)

> DRAFT. Not legal advice. **Real billing stays off** until prices, GST and these terms are
> reviewed ([LAUNCH_PLAN.md §4](../LAUNCH_PLAN.md#4-pricing-assumptions-and-cost-to-serve)).
> Options marked **DECISION** need your choice. The recommended option is listed first.
> The behaviour described matches the product ([BILLING.md](../../BILLING.md)).

## 1. Plans and prices

1.1 Plans, their limits and prices are shown at [pricing URL] and in **Settings → Billing**.

1.2 **Prices exclude GST at the applicable rate (currently 18% for software services; CA to
confirm), shown separately on the invoice.** **DECISION:** prices excluding GST (recommended
for business customers) or including it.

1.3 We will give at least [30] days' notice of a price increase. It takes effect at your next
renewal after the notice period.

## 2. Free trial

2.1 New workspaces get a free trial of [30] days (the current setting, `TRIAL_DAYS`) on the Starter plan. No payment details are needed.

2.2 When the trial ends without a subscription, the workspace becomes **read-only**:

- you can view and export your data;
- you cannot add or change it.

Nothing is deleted at this point. Data is kept for [90] days after the trial ends, then deleted
after an email reminder (**deletion process to be built**).

## 3. Paying

3.1 Subscriptions are paid in advance, monthly or annually, through Razorpay. They renew
automatically until cancelled.

3.2 **Failed payment:** you keep full access for a grace period of [7] days while Razorpay
retries. After that the workspace becomes read-only until payment succeeds.

3.3 **Upgrades and downgrades:**

- A plan change starts a new subscription period.
- **Unused time on the old plan is not credited** (the product does not prorate today).
  **DECISION:** keep this, or credit unused time manually for upgrades.
- You cannot downgrade to a plan smaller than your current usage.

3.4 GST invoices are issued by [company / accounting process]. **To set up with your CA:**
Razorpay receipts are not GST tax invoices.

## 4. Cancelling

4.1 You can cancel at any time in **Settings → Billing**.

4.2 Access continues until the end of the period you paid for. The workspace then becomes
read-only, as in 2.2.

4.3 We do not charge cancellation fees.

## 5. Refunds

**DECISION:** choose one.

- **Option A (recommended for the start):**
  - **Monthly plans:** no refunds for the current month. You can cancel before the next renewal.
  - **Annual plans:** a full refund if you cancel within **14 days** of the first annual payment. After that, no refund for the remaining months.
- **Option B:** annual plans get a pro-rata refund of the unused whole months, minus any annual discount received.
- **Option C:** no refunds at all, except where the law requires one.

**In every option:**

- Refunds go back to the original payment method through Razorpay, within [7–10] working days of approval.
- Payment provider fees may not be returned by the provider. **DECISION:** absorb them (recommended) or deduct them.
- A charge made in error by us is always refunded in full.

## 6. Service problems

If the Service is unavailable for a long period because of our fault, we may, at our
discretion, extend your subscription. **DECISION:** whether to promise service credits. We
recommend not doing so until uptime history exists.

## 7. Beta customers

During the beta the Service is free. Founding-customer pricing, if offered, is agreed in
writing ([BETA_AGREEMENT_CHECKLIST.md](BETA_AGREEMENT_CHECKLIST.md)). It applies for [12]
months from the first paid month, then normal prices apply with [30] days' notice.
