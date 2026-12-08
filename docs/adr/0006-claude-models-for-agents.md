# 0006. Claude models for the agent team

- Status: Accepted
- Date: 2026-12-03
- Deciders: Product Owner, Project Manager

## Context

17 AI agents build and review the product (see `.claude/agents/`). Quality matters most for architecture, 3D, performance, medical content and reviews; cost matters for high-volume building and testing.

## Decision

| Model                                    | Used for                                                                                                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Opus 5.5 (default, `model: opus`) | Project Manager, Product Manager, Solution Architect, 3D Asset Pipeline, 3D Rendering Engineer, Code Reviewer, Performance Engineer, Security & Licensing, Anatomy Content |
| Claude Sonnet 5.5 (`model: sonnet`)      | UX Researcher, UI/UX Designer, Frontend, Backend & Cloud, QA, Release & DevOps, Data & Analytics, Docs & Community                                                         |
| Claude Fable 5.2                         | Escalation only: an Opus agent is stuck after a high-effort attempt and the Project Manager approves                                                                       |
| Claude Haiku 5.5                         | Bulk chores (renaming, formatting, simple data clean-up) when a script cannot do it                                                                                        |

## Consequences

- Reviews always run on Opus, and never by the agent that wrote the change.
- Revisit when new models are released or costs change; record the change as a new decision record.
