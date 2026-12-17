# dtc Plugin

The [`dtc`](https://github.com/brandonsturrock/dtc) CLI for the Dynatrace **classic** environment API, plus the skills that drive it. `bin/dtc` is on Claude's PATH while the plugin is enabled.

## Skills

| Skill | Description |
|---|---|
| [dt-usql](skills/dt-usql/SKILL.md) | Write, fix and run USQL queries on classic RUM sessions, actions, events and errors, with extrapolation, cross-app and 1000-group traps covered |
| [dt-classic-metrics](skills/dt-classic-metrics/SKILL.md) | Query classic timeseries through the Metrics API v2: selectors, transformations, expressions, web and mobile RUM metrics, retention and silent-empty traps |

## Requirements

- macOS (tokens live in the Keychain) and Python 3.9+.
- Claude Code only. claude.ai and Cowork don't install plugins that ship a `bin/` folder.
- A classic **access token** (not a personal access token) with `DTAQLAccess` for USQL and `metrics.read` for metrics.

## Installation

```
claude /plugin marketplace add brandonsturrock/brandon-insights
claude /plugin install dtc@brandon-insights
```

Reload after install:

```
claude /reload-plugins
```

Then register a tenant. Copy the token first, and never paste it into the chat:

```
dtc config set-context prod --environment https://<tenant>.apps.dynatrace.com --safety-level readonly
pbpaste | dtc config set-credentials prod
```

## Updating dtc

`bin/dtc` is a copy of `dtc.py` from the dtc repo. After changing the CLI there, copy it over and bump `version` in `.claude-plugin/plugin.json`.
