# 0004. Static files on a CDN first; backend later

- Status: Accepted
- Date: 2026-12-03
- Deciders: Solution Architect, Backend & Cloud Engineer, Product Owner

## Context

Version 1 is a free viewer with no accounts. Speed and cost matter more than server features.

## Options

1. **Static app + 3D chunks on a CDN** (for example Cloudflare Pages + R2). Near-zero cost, fast worldwide, nothing to keep running.
2. A server from day one. Enables accounts and analytics but adds cost, latency and security work before it is needed.

## Decision

Option 1. The app, `manifest.json` and hashed 3D chunks are static files. Chunks are served with `Cache-Control: public, max-age=31536000, immutable`; `manifest.json` and `index.html` with short caching.

## Consequences

- No personal data is stored in version 1, which keeps privacy simple.
- Accounts, progress sync and quizzes (Phase 2+) add `services/api` with its own decision record.
- The exact CDN provider is chosen when the first deploy is set up; any static host with HTTP/2 or HTTP/3 and long-lived caching works.
