// DQL text for the explorer. The timeframe is not part of the text: useDql passes it.

export interface TimeRange {
  from: string;
  to: string;
}

/** What the TimeframeSelector shows (expressions) and what the query API gets (ISO). */
export interface ExplorerTimeframe {
  selector: TimeRange;
  query: TimeRange;
}

// The query API's defaultTimeframeStart/End reject `now()-7d` (INVALID_TIMEFRAME); send ISO only.
export function lastDaysTimeframe(days: number, now: Date): ExplorerTimeframe {
  return {
    selector: { from: `now()-${days}d`, to: "now()" },
    query: { from: new Date(now.getTime() - days * 86_400_000).toISOString(), to: now.toISOString() },
  };
}

/** DQL double-quoted string literal. */
export const dqlString = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export const FRONTENDS_QUERY = `fetch user.events
| filter characteristics.has_user_action
| summarize count=count(), by: {frontend.name}
| sort count desc`;

/**
 * One row per action x destination x url.path. Only first-party requests keep their url.path:
 * third-party and CDN requests (analytics beacons, session replay, images) say nothing about what an
 * action does. Events are kept (url.path just becomes null), so counts and names stay complete;
 * filtering events on url.provider would drop every action without a first-party request (~80% on Newlook_2).
 */
export const actionsQuery = (frontend: string): string => `fetch user.events
| filter frontend.name == ${dqlString(frontend)}
| filter characteristics.has_user_action
| fieldsAdd url.path = if(url.provider == "first_party", url.path)
| summarize count=count(),
    viewSources=collectDistinct(view.source.name),
    pageSources=collectDistinct(page.source.name),
    elements=collectDistinct(ui_element.detected_name),
    by: {user_action.name, user_action.type, view.name, page.name, url.path}
| sort count desc`;
