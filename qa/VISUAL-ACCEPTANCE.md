# Visual acceptance criteria

The browser runner must exercise 360, 390, 412, 768, and 1440px in both LTR
and RTL. A candidate passes only when there is no horizontal overflow, keyboard
focus remains visible and ordered, the fixed CTA does not collide with the
bottom navigation, and safe-area padding is present.

The route fixtures also require loading, retryable error, and empty states to
remain addressable. The deterministic source gate checks these hooks when
Playwright is unavailable; it does not claim pixel-level visual parity.
