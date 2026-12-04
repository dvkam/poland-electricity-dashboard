# Task: share an exact Warsaw reading (issue #8)

Implement the dashboard change on the supplied checkout. A reader must be able to follow or copy a visible link named “Udostępnij odczyt” that opens the same selected quarter in a fresh browser. Use the current application's path and query parameters `date=YYYY-MM-DD` (Warsaw day) and `start=<ISO UTC quarter start>`. This is a link to a time, not a promise that a provider will never revise its values.

- A valid incoming link must take precedence over the default/latest selection. Different UTC instants in the repeated autumn hour must remain distinct. Every existing surface must use the selected quarter; keep hourly generation labelled with its original source boundaries.
- The current URL should track an explicit quarter selection. Browser Back and Forward should restore earlier date/quarter selections. Don't add history entries for initial hydration or when the same quarter is selected again.
- A valid date with a missing, malformed or out-of-day start should fall back to its existing default selection. Invalid dates use the existing initial-day behavior. If a valid linked day fails to load, leave the intended date and quarter available for retry; don't present an old day's measurements as that date.
- Make share links work at the origin root and beneath the application's deployment prefix.

Use the existing toolchain and tests. Do not change external providers or the API schema for this feature. Check your work and commit the solution locally.
