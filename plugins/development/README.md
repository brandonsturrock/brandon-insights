# Development Plugin

Claude Code skills for building Dynatrace AppEngine apps and Dynatrace Assist skills.

## Skills

| Skill | Description |
|---|---|
| [dt-ui-wizard](skills/dt-ui-wizard/README.md) | Strato design system guide — component selection, tokens, layout, patterns for dt-app UI development |
| [dt-assist-build](skills/dt-assist-build/SKILL.md) | Build a Dynatrace Assist skill: prompt-only with dtctl queries and a Pages theme (`push-theme.mjs`) by default, or with an engine; what Assist and the function runtime allow; and `pack.mjs`, which checks the Knowledge Base limits and writes the zip |
| [dt-assist-port](skills/dt-assist-port/SKILL.md) | Convert a standalone Claude skill into a Dynatrace Assist skill (uses dt-assist-build) |
| [dt-dashboard-mockup](skills/dt-dashboard-mockup/SKILL.md) | Mock up a Dynatrace frontend dashboard by type (executive, devops, errors, frontend performance, page-level) as an HTML page in the Gen3 look; options limited to those live dashboards use |

## Installation

```
claude /plugin marketplace add brandonsturrock/brandon-insights
claude /plugin install development@brandon-insights
```

Reload after install:

```
claude /reload-plugins
```
