# Rota & Availability

## 1. Four layers of truth

| Layer | Table | Question it answers |
|---|---|---|
| Salon is open | `opening_hours` | "Do we trade on Monday?" |
| Person is working | `shifts` | "Is Anya in on Monday, and 09:00–17:00?" |
| Person is unavailable | `time_off` | "Is Anya on holiday that week?" |
| Chair is free | `appointments` | "Is 10:30 already taken?" |

A slot is bookable only when all four agree. This is why the website cannot advertise a time nobody can work.

## 2. Shift rules

- A shift is `(staff_id, work_date, start_time, end_time, break_min, notes, source)`.
- `source` is `manual`, `recurring`, `copy` or `pattern`. It records how the row was created so the
  matrix can distinguish a generated series from a hand-edited override.
- Shifts may not overlap **for the same person on the same day** — enforced by the API (409 `shift_overlap`).
- A shift outside the salon's opening hours raises a **warning**, not an error (salons do pre-open prep).
- `break_min` is subtracted when computing capacity and utilisation, and blocks the middle of the shift for bookings only if `settings.rota.block_break = 1` (default 0 — breaks are flexible in practice).
- Deleting a shift does **not** cancel existing bookings. It surfaces them as `unrostered` warnings in the rota view so the manager can resolve them deliberately.

## 3. Conflict detection

`GET /api/admin/rota?week=...` returns a `conflicts[]` array alongside the grid:

| Code | Meaning | Suggested fix |
|---|---|---|
| `shift_overlap` | Two shifts for one person overlap | Trim or merge |
| `timeoff_overlap` | Shift falls inside approved leave | Remove shift or decline leave |
| `outside_hours` | Shift starts/ends outside opening hours | Extend hours or adjust |
| `unrostered_booking` | A booking exists on a day with no matching shift | Add a shift |

Conflicts are advisory in the UI and blocking only where noted (overlap). Capacity and skill problems
are prevented earlier by availability: staff without the required skill are not offered, and a service
longer than the remaining shift produces no slot.

## 4. Availability algorithm

```
slots(serviceIds, staffId, date):
  dur      = Σ duration(serviceIds)
  buffer   = max(buffer(serviceIds))
  block    = dur + buffer
  step     = settings.booking.slot_step_minutes      // 15
  notice   = settings.booking.min_notice_minutes     // 120
  horizon  = settings.booking.horizon_days           // 60

  if date is closed                      → []
  candidates = staff where (staffId = any or id = staffId)
                 and has all skills
                 and has a shift that date
  for each candidate m:
    windows = shift(m, date) minus time_off(m, date) minus booked(m, date)
    for t in grid(windows, step):
      if t >= now + notice and t <= now + horizon
         and [t, t+block) fits inside one free window:
            emit { start:t, end:t+dur, staffId:m }
  dedupe by start (keep first staff), sort ascending
```

Notes:

- `end` returned to the client is the **service end**, not including buffer; buffer stays internal so the next slot can start on time.
- The same person may serve back-to-back bookings with zero gap if buffer = 0.
- "Any staff" returns one slot per start time with the chosen stylist's name, so the client still sees who they got.
- Availability is recomputed per request; there is no server-side cache. The admin calendar auto-refreshes
  every 30 seconds, which is a UI poll rather than cached availability.
- An empty result also includes `reason` (`past`, `too_far`, `closed`, `no_staff`, `not_qualified`,
  `no_shift`, `fully_booked`) and a human-readable `message` so the admin can explain the gap.
- `ignoreNotice` is used only by `GET /api/admin/availability` and desk bookings. It removes the
  online minimum-notice wait (with a 5-minute grace) so a walk-in can start in the free time left
  today. Opening hours, shifts, time off, blocks and existing appointments are still enforced.
- Desk bookings may pass any `start` minute, not only the 15-minute availability grid, because
  `assertBookable` checks the free window rather than grid membership. Online bookings still use the
  generated grid.

## 5. Rota UI

The Rota screen has two sub-tabs: **Rota** and **Team directory**.

### 5.1 Week matrix

- The header shows `DD/MM/YYYY - DD/MM/YYYY` with `<` / `>` week steppers, **This week**,
  **Copy week** and **Apply pattern**.
- A **Salon opening hours** summary row is read from `opening_hours`; closed days show "Closed".
- One row per active staff member shows the avatar, role and `n.n hrs/week` (shift minutes minus breaks).
- Each day cell shows shifts (`09:00 - 18:00` plus break and a source label), an approved/pending
  leave label, or "Off"/"Salon closed".
- Generated shifts use a dashed accent. In a mixed week, generated shifts are labelled "Recurring" and
  manual overrides "Custom"; when the whole week is generated only the accent is shown.
- Clicking a cell opens a popover headed with the staff name and `DAY, DD/MM/YYYY`:
  - **Edit day** edits the day's shift. With multiple non-overlapping shifts it opens a day list with
    per-shift **Edit** and **+ Add shift**.
  - **Add time off** opens the leave request pre-filled with the staff member and date.
  - **New schedule** creates a recurring weekly pattern (see 5.3).
- **Copy week** duplicates into the next week by weekday offset, skipping cells that already have shifts.
- **Apply pattern** uses the previous 28 days, takes each member's earliest start, latest end and
  weekdays worked, and creates the missing shifts with a 30-minute break.

### 5.2 Team directory

- Lists all staff (active and inactive) with avatar, name, title/employment, access pills and
  services/commission.
- Pills: Owner/Manager/Reception/Basic access, Can log in / Login off, No login, Provides services,
  Inactive.
- **+ Add team member** opens the staff editor.
- Clicking a card opens the profile, services and **Access & permissions** editor.
- Only an owner can change another linked login's role/active flag; self-lockout and demoting the last
  active owner are blocked, and every change is audited.

### 5.3 Recurring schedules

- `POST /api/admin/rota/recurring` accepts `staffId`, `startDate`, `start`, `end`, `breakMin`,
  `weekdays` (0 = Sunday … 6 = Saturday), `weeks` (1–26) and optional `notes`.
- Dates are anchored to the Monday of `startDate`.
- Every occurrence is checked for overlap before writing. Clashing dates are skipped; if every
  occurrence clashes the request fails with 409 `no_availability` and nothing is written.
- Created shifts use `source = recurring`. Editing one occurrence marks it `manual`, so it becomes a
  "Custom" override.

## 6. Time off

- Requested by staff, approved by manager/owner.
- Only `approved` leave blocks availability.
- Leave spans whole dates (`start_date`..`end_date`, inclusive) — partial days are handled as a shift edit instead.
- Approving leave that clashes with a shift returns the clashing shifts so the manager can act immediately.
- Opening the request from a rota cell pre-fills the staff member and the clicked date.

## 7. Capacity & utilisation

```
rostered_minutes = Σ (shift_minutes − break_min) for the period
booked_minutes   = Σ appointment service minutes (status not cancelled/no_show)
utilisation      = booked_minutes / rostered_minutes
```

Reported per staff member per week on the dashboard and in `GET /api/admin/reports`.

## 8. Fairness checks (v1.1)

Designed, not built: flag staff whose Saturday count or late finishes exceed the team average by 20%, and warn when a stylist works 6+ consecutive days.

## 9. Edge cases

| Case | Handling |
|---|---|
| Booking made, then shift deleted | Booking survives; rota view flags `unrostered_booking` |
| Two clients book the last slot simultaneously | Second request fails the in-transaction re-check → 409 with alternatives |
| DST change night | All maths in UTC; local dates converted with the salon timezone |
| Staff works across midnight | Not supported in v1 (shift must end same day) |
| Service longer than the shift | No slots emitted; existing bookings remain visible in the calendar |
