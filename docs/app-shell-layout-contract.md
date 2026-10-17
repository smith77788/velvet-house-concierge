# App-first shell and layout contract

This document describes the isolated shell contract for the Telegram Mini App. It is
implemented by `src/components/site/AppShell.tsx` and the pure layout/runtime helpers
in `src/lib/app-shell.ts`.

The shell is an application frame, not a page wrapper: it owns viewport sizing,
safe-area compensation, fixed-layer stacking, direction, and asynchronous screen
states. Feature routes own their data fetching and domain actions and provide content
through the shell slots.

## Scope and adoption

The contract is deliberately isolated. It does not replace the current root layout,
route tree, studio, payment, or privacy modules in this slice. A route can adopt it
incrementally:

```tsx
<AppShell
  topBar={<TopBarContent />}
  bottomBar={<TabBarContent />}
  cta={<AppShellAction onClick={submit}>Continue</AppShellAction>}
  state={requestState}
  onRetry={retry}
>
  <RequestContent />
</AppShell>
```

`topBar`, `bottomBar`, and `cta` are inner slot content. The shell owns the semantic
`header`, `nav`, and fixed/sticky positioning wrappers. Do not pass a second fixed
wrapper into a slot; it would create a competing stacking context and can reintroduce
CTA overlap.

The shell is safe to render in SSR or a browser preview. It does not authorize a
request: the `data-app-shell-auth` attribute is only a presentation/runtime signal.
Every protected API and route must continue to enforce server-side Telegram auth and
role checks.

## Safe-area and layer ownership

The shell consumes `env(safe-area-inset-*)` and accepts deterministic numeric insets
for tests or a device adapter. Insets are clamped to finite, non-negative values;
hostile or missing measurements fall back to zero. Horizontal padding uses logical
properties so the same rules work in LTR and RTL.

On mobile/tablet the stack is:

```text
top safe area
  └─ sticky top bar
content
  └─ reserved bottom space
       ├─ CTA height
       ├─ layer gap
       ├─ tab bar height
       └─ bottom safe area
```

The pure helper exposes the exact numeric contract:

```text
ctaBottomOffset = safeBottom + tabBarHeight + layerGap
bottomReserve    = safeBottom + tabBarHeight + ctaHeight + layerGap
contentPadding   = bottomReserve + contentGap
```

When a layer is absent, its term is removed. The CTA is therefore always above the
tab bar and the safe area, while the main content reserves enough room for the last
interactive element to remain reachable. `pointer-events` are disabled on the CTA
host and re-enabled only for its direct child to prevent an empty overlay from
blocking the screen.

At desktop width the tab bar becomes normal document flow and the CTA becomes a
sticky action region. The helper and CSS both stop reserving the mobile tab bar at
that breakpoint.

## Viewport tiers and responsive behavior

The contract is mobile-first and uses these tiers:

| Width        | Tier      | Shell behavior                                    |
| ------------ | --------- | ------------------------------------------------- |
| `< 360px`    | `compact` | tighter horizontal padding and compact CTA height |
| `360–767px`  | `phone`   | fixed bottom tab bar and CTA stack                |
| `768–1023px` | `tablet`  | wider content gutters, same fixed-layer model     |
| `>= 1024px`  | `desktop` | tab bar in flow, sticky CTA, desktop gutters      |

During SSR/hydration, an unknown width resolves to `phone`. The client measures the
viewport after mount and updates on resize. This avoids rendering a desktop-only
structure before the browser knows its width.

Every route adopting the shell should be checked at 360, 390, 412, 768, and 1440px,
in both directions, with and without a Telegram WebApp SDK.

## Telegram and browser fallback

`resolveAppShellRuntime` distinguishes three runtime cases:

| Runtime                          | Mode       | Auth signal | Native controls |
| -------------------------------- | ---------- | ----------- | --------------- |
| Browser/SSR preview              | `browser`  | `anonymous` | unavailable     |
| Telegram SDK without launch data | `telegram` | `anonymous` | available       |
| Telegram SDK with launch data    | `telegram` | `signed`    | available       |

The last row means that launch data is present in the client runtime; it is not proof
of authorization. The backend must validate `initData` before returning protected
data. Browser fallback must show normal in-app controls and a retry/error state
instead of waiting forever for Telegram APIs.

## Direction and localization

`resolveAppShellDirection` maps `rtl`, `ar`, and `ar-*` locales to `rtl`; other
locales use `ltr`. The root receives both a `dir` attribute and a CSS direction
variable. Shell CSS uses `inset-inline-*`, `padding-inline-*`, and logical alignment
where positioning is direction-sensitive. Feature components remain responsible for
localized labels and locale-aware number/date formatting.

## Loading, error, disabled, and ready states

`resolveAppShellState` is the single state contract used by the boundary and primary
actions:

| State      | Content contract                     | Action contract           | Accessibility                                |
| ---------- | ------------------------------------ | ------------------------- | -------------------------------------------- |
| `loading`  | skeleton or supplied loading content | disabled                  | status, `aria-busy=true`, polite live region |
| `error`    | localized error plus optional retry  | only retry may be enabled | alert, assertive live region                 |
| `disabled` | unavailable explanation              | disabled                  | `aria-disabled=true`, no interaction         |
| `ready`    | route content                        | interactive               | live region off                              |

`AppShellAction state="loading" | "error" | "disabled"` enforces the same disabled
rule at the button boundary. A route must not show a second primary action behind an
error or disabled boundary. Retry handlers should be idempotent and report their
request outcome to the route's existing telemetry, without putting private payloads
into analytics.

## Visual and operational checks

Before enabling a route behind the shell, verify:

- the CTA does not cover the last field or card at 360/390/412px;
- the bottom tab bar does not cover the CTA, including a device bottom inset;
- keyboard focus remains visible and `:focus-visible` is obvious in LTR and RTL;
- Telegram and browser preview both leave loading and error states;
- reduced-motion mode removes skeleton animation;
- the route does not treat `data-app-shell-auth` as an authorization decision;
- desktop layout does not reserve a phantom mobile tab bar;
- screenshots and interaction checks pass at all five widths and both directions.

The contract is feature-flag friendly because adoption is at the route boundary. A
route can be rolled back to its previous layout without changing the pure helpers or
the server contracts. Keep the shell feature flag separate from payment, privacy, and
trust flags so a visual rollback cannot change data access.
