# Official Problem Statement — SW-4: Habitat Layout Creator

**Track:** Software  
**Event:** StarForge — 24-Hour National Level Hackathon  
**Source:** StarForge Problem Statements PDF, page 11.

## Problem context

A space habitat has to keep a crew healthy for weeks or years, and every cubic metre costs money. Poor layouts cause problems such as noisy exercise areas next to sleeping quarters, blocked exits, or too little room per person.

## Challenge

Build an interactive tool where users enter crew size, mission length, and habitat shape, place zones (sleep, exercise, hygiene, food, work, medical, storage), and get automatic checks and a score for the layout.

## Expected outcomes

- An easy editor for placing zones.
- Checks for volume per crew member, conflicts between neighbouring zones, noise, and emergency exit paths, with rules that change by crew size and mission length.
- A score with improvement suggestions.
- Ability to save and compare layouts.

## Product interpretation

HABITERRA (formerly ORBITAL) will implement these outcomes as a 2D habitat layout editor with an explainable, configurable rule engine. The MVP will use transparent prototype assumptions where the problem statement does not prescribe numerical thresholds.

## Scope boundary

The official statement does not prescribe exact numerical safety standards, a specific AI model, a 3D editor, or a particular technology stack. These must not be represented as official requirements.
