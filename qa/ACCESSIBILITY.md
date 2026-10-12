# Accessibility QA

`scripts/accessibility-regression.mjs` is the browser-level gate for semantic
roles, accessible names, keyboard focus, reduced motion, live regions, touch
targets, safe-area layouts, mobile overflow, and RTL at 360/390/768/1440px.
It requires the repository's Playwright dependency and a running preview server.

When Playwright is unavailable, run:

```bash
node qa/accessibility-static.mjs
```

The static gate checks source-level invariants for focus indicators, reduced
motion, RTL direction, keyboard carousel support, `aria-live`, 44px calendar
controls, Telegram safe-area hooks, and positive `tabindex`.
