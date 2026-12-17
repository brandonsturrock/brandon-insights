# Frontend data (RUM and synthetics)

Field names for `mock.data` briefs, taken from the Dynatrace Semantic Dictionary and the `dt-obs-frontends` skill. Name only these. If a tile needs data that isn't listed here, say in `mock.notes` that the source is unconfirmed.

## Sources
| Source | One record |
|---|---|
| `fetch user.events` | One RUM event. Scope it with a flag: `characteristics.has_page_summary`, `has_view_summary`, `has_navigation`, `has_user_action`, `has_error`, `has_request`, `has_failed_request`, `has_long_task`, `has_app_start`, `has_crash`, `has_anr` |
| `fetch user.sessions` | One session, filtered on session start and written about 30 minutes after the session ends |
| `timeseries dt.frontend.*` | Pre-aggregated. Keys: `web.page.largest_contentful_paint`, `web.page.interaction_to_next_paint`, `web.page.cumulative_layout_shift`, `web.navigation.time_to_first_byte`, `web.navigation.load_event_end`, `error.count` (by `error.type`), `request.count`, `request.duration`, `user_action.count`, `user_action.duration`, `session.active.estimated_count`, `user.active.estimated_count`, `mobile.app_start.count`, `mobile.app_start.duration` |
| Synthetic executions | Records with `event.kind == "SYNTHETIC_EVENT"`. Synthetic traffic also appears in `user.events` and `user.sessions` with `dt.rum.user_type == "synthetic"` |

Dimensions: `frontend.name`, `page.name`, `view.name`, `browser.name`, `os.name`, `device.type`, `geo.country.iso_code`, `geo.city.name`, `dt.rum.user_type`.

## Web
- **Releases:** web has no version field (`app.version` is mobile only). Compare web releases by timeframe, or by a version the app sets as a custom property, and say so in `mock.notes`.
- **Pages:** `page.name`, `page.url.path`, `view.name`, `navigation.type`.
- **Vitals:** `web_vitals.largest_contentful_paint`, `interaction_to_next_paint`, `first_contentful_paint`, `time_to_first_byte` and `cumulative_layout_shift`. CLS is stored ×10,000, in events and in the `dt.frontend.web.page.cumulative_layout_shift` metric alike.
  - Good / poor thresholds: LCP 2.5 / 4 s, INP 200 / 500 ms, CLS 0.1 / 0.25, TTFB 800 / 1,800 ms, FCP 1.8 / 3 s.
- **TTFB parts** (page summaries, experimental, ms): `ttfb.waiting_duration` (redirects, service worker), `ttfb.dns_duration`, `ttfb.request_duration` (network plus server). No connect part; TTFB minus the three is connection setup.
- **Errors:** `error.type`, `error.id`, `exception.message`, `exception.type` and `exception.file.full`. Failed requests carry `characteristics.has_failed_request` and no `error.type`. Request errors with status 0 are mostly third-party calls blocked by ad blockers (analytics, ad pixels); left in, they push "sessions with errors" past 90%. Rate failures on `http.response.status_code != 0` or first-party domains, and use JS exceptions (`error.exception_count` on sessions) for an error-rate headline.
- **Requests:** `duration`, `http.response.status_code`, `http.request.method`, `url.domain`, `url.path`, `performance.initiator_type`.
- **Users:** `dt.rum.instance.id` is one browser or app install across sessions; count it distinct for "users affected". `user.identifier` is the app-set user tag, often empty.
- **Sessions:** in `user.sessions`, `frontend.name` is an array (a session can span frontends), so a split by frontend counts such a session under each. `dt.rum.session.id`, `duration`, `characteristics.is_bounce`, `end_reason`, and the counts `navigation_count`, `user_action_count`, `request_count` and `error.count`.

## Mobile
- **App starts:** `app_start.type` (`cold`, `warm`, `hot`) with `duration`. Cold starts are good under 3 s and poor over 5 s.
- **Crashes:** `exception.crash_signal_name` and `error.is_fatal`.
- **Versions and devices:** `app.version`, `app.short_version`, `device.model.identifier`, `device.manufacturer`.
- Crash-free rate has no field. Derive it per session.

## Synthetic
- **Monitor:** `dt.synthetic.monitor.name`, `dt.synthetic.monitor.id`, `frontend.name`.
- **Result:** `result.status.code` and `result.status.details` (`SUCCESS` or `FAIL`). Derive availability from these.
- **Duration and failures:** `result.statistics.duration`, `result.failed_step.name`, `result.failed_step.url`.
- **Steps:** `dt.synthetic.step.name`, `dt.synthetic.step.type`, `dt.synthetic.step.sequence_number`.
- **HTTP timings:** `result.statistics.time_to_first_byte`, `tcp_connect_time`, `tls_handshake_time`, `host_name_resolution_time`, `response_status_code`.
- **Location:** `result.location.type`, `dt.active_gate.id`. No location-name field is confirmed.

## Units
Event durations (`duration`, `web_vitals.*`) are nanoseconds, and `dt.frontend.*` durations are milliseconds. Mock records in ms with a `unitsOverrides` of `time`/`millisecond`, and say in `mock.data` that the real query converts nanoseconds or uses the metric.
