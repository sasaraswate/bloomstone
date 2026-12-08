# Calendar sync with Airbnb, Booking.com and others (iCal)

Most booking sites can share a unit's calendar as an **iCal link**. Bloomstone uses these links
to keep calendars in step.

**iCal shares dates only:**

- no guest names, prices or messages;
- it is not instant. Sites usually read a link every 30 minutes to a few hours, so a stay sold
  on two sites inside that gap can still clash. Bloomstone shows such clashes on the Calendar.

## Bring another site's bookings in (import)

1. On the other site, find the unit's **export calendar** link. Look in the listing's
   calendar or availability settings; the name varies by site. Copy it.
2. In Bloomstone go to **Calendar → Calendar sync → Connect a calendar**. Choose the unit and
   the site, and paste the link.
3. Bloomstone syncs straight away, then every 30 minutes (adjustable from 15 minutes to 6 hours).

Nights from the other site appear as **blocked** on the unit. They are not bookings: there is no
guest and no money. If you try to book those nights in Bloomstone, it warns you first.

## Send Bloomstone's bookings out (export)

1. **Calendar → Calendar sync → Create export link** for the unit. Copy the link.
2. On the other site, find **import calendar** (or "sync another calendar") for the listing,
   and paste it.

Treat the export link like a password: anyone with it can see which nights are booked, but
not who is staying. If it leaks, **Create new link** and update the other site.

## Status

| Status         | Meaning                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Up to date     | The last download worked                                                                                                                     |
| Not synced yet | Just added                                                                                                                                   |
| Retrying       | The last download failed; Bloomstone tries again with growing gaps                                                                           |
| Out of date    | No successful download for longer than expected                                                                                              |
| Failing        | Three downloads in a row failed. Open it for the reason; usually the link changed or was revoked on the other site. Existing blocks are kept |
| Paused         | You paused it                                                                                                                                |

**Sync now** refreshes straight away, at most once every 30 seconds.
