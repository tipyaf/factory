# ADR-0044 — Privacy-respecting usability analytics

- Status: Accepted
- Date: 2026-12-07

## Decision
The factory measures its own usability: anonymous, aggregated interaction events (no content, no keystrokes), timings of the main journeys, friction signals (back-and-forth, abandoned flows, errors shown). Computed inside the factory, never sent outside, opt-out per user. Results on a maintainer data page.
