# Properties and units

- **Property:** a location, with its address, check-in and check-out times, time zone,
  currency and amenities.
- **Unit:** what a guest books. Each unit has:
  - a **code** (for example `G-101`) and a type (1BHK, villa and so on);
  - bedrooms and bathrooms;
  - the **maximum number of guests**;
  - a **base rate**, a minimum rate and a maximum rate.

**Codes matter.** Imports, exports and calendar links use the property and unit codes. Pick
short codes you will not change, such as `GOA` and `G-101`.

## Adding many at once (CSV)

1. **Properties → Import CSV → download the template.** It contains example rows; replace
   them with yours.
2. Use one row per unit. Repeat the property's details on each of its units' rows.
3. Upload. Bloomstone **checks the whole file first** and shows every problem with its row
   number. Nothing is saved until the file is clean.
4. Importing the same file again is safe: rows are matched by code and updated, never duplicated.

**Spreadsheet tip:** format code columns as text. Otherwise `0101` becomes `101`.

## Changing and archiving

- Edit a property or unit from its page.
- **Archive** a property or unit instead of deleting it. Its history and reports are kept, and
  it stops counting towards your plan's limit. You can restore it later.

## Photos

You can add captions and set the order, but uploading image files is not available yet.
