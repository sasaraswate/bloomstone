# Importing your existing bookings

Use this once, when you start, to bring in future stays and recent history. After that, add
new bookings as they come.

1. **Bookings → Import bookings → Download the template.**
2. Fill in one row per booking. You need:
   - `property_code` and `unit_code` (as on your Properties page);
   - `check_in` and `check_out` as `YYYY-MM-DD`;
   - the guest's name.

   Everything else is optional:
   - `status`;
   - guests, email and phone;
   - `channel` (such as `airbnb` or `booking_com`) and its `external_booking_id`;
   - amounts and notes.

3. **Status for past and current stays:**
   - stays that have ended must be `checked_out`;
   - a guest staying now is `checked_in`;
   - leave status blank for future stays (they become confirmed).
   - Cancelled bookings are not imported.
4. **Upload.** Bloomstone checks every row against your units and existing bookings.
   - If **any** row has a problem, such as overlapping dates, an unknown unit or too many
     guests, **nothing is imported**. You see each problem with its row number.
   - Fix the file and choose it again.
5. When the file is clean, click **Import now**.

**Good to know:**

- **Importing the same file twice is safe.** Bookings already there are shown as _already
  here_.
- **Room revenue:** if you leave it blank, it is your base rate × nights. Fill it in for
  accurate reports.
- **Calendar warnings:** a warning that another site's calendar shows the same nights usually
  means it is the same booking. That is expected.
- **Past stays do not create housekeeping tasks.**
- **Delete the file** from your computer and email once imported. It contains guest details.

**Getting a file out of an OTA:** most extranets have a reservations export. Ask us on the onboarding call and we will map the
columns with you ([data migration guide](../DATA_MIGRATION.md)).
