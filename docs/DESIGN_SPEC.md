# UI / UX Design Specification

## Product personality

Mission-control engineering workstation: precise, calm, modern, credible, and easy to scan. It should look like a serious planning tool rather than a generic chatbot or landing page.

## Main screen layout

1. **Top bar:** HABITERRA identity (◎ mark, name, tagline "Designing Humanity Beyond Earth"), current scenario, save status, audit action.
2. **Left panel:** scenario inputs and zone palette.
3. **Center:** large 2D habitat canvas with grid, scale, zones, exit, and route overlay.
4. **Right panel:** audit status, score, findings, recommendations.
5. **Bottom / modal:** saved layouts and comparison when requested.

## Visual hierarchy

- Canvas is the main focus.
- Audit status is immediately visible but not alarmist.
- Findings are grouped by severity.
- Each zone type has a consistent color and icon; never rely on color alone.
- Use restrained dark navy / graphite surfaces with one bright accent and clear status colors.
- Ensure text contrast and readable labels at presentation distance.

## Interaction details

- Zone palette clearly indicates add action.
- Selected zone has visible handles and a property editor.
- Dragging should not trigger accidental text selection.
- Show dimensions and position in a consistent unit.
- Explain why a zone is flagged and link the finding to the affected zone.
- Provide a clear “Run habitat audit” action.
- Include a demo/reset scenario action only if clearly distinguished from user data.

## Demo readiness

Use a preloaded example scenario that contains:
- One overlap or boundary issue.
- One noise/adjacency warning.
- One egress obstruction.
- Enough correctly placed zones to make the scenario believable.

A judge should understand the product in under 30 seconds without narration.
