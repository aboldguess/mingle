# Measurement

What Mingle counts, where it is kept, and who can see it.

## At an event

`apps/web/src/world/metrics.ts` ticks once a second in each browser and posts a summary to
`POST /api/meetings/:code/activity` every 30 seconds and on leaving. The join token proves the sender
was let in, and the server never credits more time than has passed on its own clock.

- **Conversation**: you and someone else within 3 m, in the same room, with either of you having
  spoken in the last 10 seconds. A minute or more in total counts as a meaningful conversation. Both
  sides report it, and the longer count is used.
- **Heat**: seconds stood on each square metre, added across everyone.
- **Talks**: time in the hall or on stage while something is on the big screen.
- **Introductions**: "Worth meeting" nudges shown and followed.

The path you walked is drawn on your own scorecard and is never sent.

| Table | Holds | Kept |
| --- | --- | --- |
| `event_activity` | One row per person: seconds, talks, nudges, reactions, media seconds | 12 months |
| `event_presence` | Who was there in each 5-minute slot | 12 months |
| `event_encounters` | Seconds in conversation, per pair | 12 months |
| `event_heat` | Person-seconds per square metre, not tied to anyone | With the event |
| `feedback` | Ratings and comments | 12 months |
| `funnel_daily` | Counts by day, step and source | Kept |

## The organiser's report

`GET /api/meetings/:code/report`, hosts only, shown at `/report/<code>`. It never says who talked to
whom. Free gets headline numbers, Host adds attendance through the event, talks and comments, and Pro
or an Event Pass adds the heat map, the who-met-whom picture and the spreadsheet. Five minutes after an
event with three or more people ends, the host is emailed a link.

## The launch page

`/launch` shows visits, demo plays, sign-ups and first events by source, demo feedback, and media
hours. It is for the confirmed address in `CONTACT_EMAIL` or `PLATFORM_ADMIN_EMAILS`. Put `?ref=name`
on a link to give a post its own row. Without one, the linking site's name is used. There is no cookie
and no visitor id; a tab remembers which steps it has counted in session storage.

Media hours need the LiveKit webhook (set up by `./mingle`; see DEPLOYMENT.md for LiveKit Cloud).
