# Velvet House — Build Plan

A cinematic, conversion-optimized luxury agency site with a real backend (profiles, bookings, admin) and a simulated deposit checkout. Framed as a Netherlands-licensed agency with proper 18+ gating, KvK/license placeholders, and discreet editorial tone.

## Design system

- **Palette:** matte black `#0A0A0A`, ivory `#F5F1E8`, champagne gold `#C9A961` (with `--gradient-gold` and `--shadow-gold-glow` tokens). All defined as `oklch` in `src/styles.css`.
- **Typography:** Playfair Display (serif, headlines) + Inter (sans, UI), loaded via Google Fonts.
- **Components:** glassmorphism cards (`backdrop-blur` + ivory/5 borders), gold hairline dividers, hover image zoom, fade-up reveals, sticky bottom CTA on mobile.
- **Motion:** Framer Motion for page transitions, hero parallax, staggered reveals, animated full-screen menu overlay.

## Routes (TanStack file-based)

```
/                      Hero, featured profiles, why us, coverage map, testimonials, FAQ
/profiles              Directory with filters (city, age, language, availability, travel)
/profiles/$id          Gallery + bio + sticky Invite/Concierge CTAs + similar profiles
/about                 Philosophy, privacy, network, principles
/contact               Form + WhatsApp/Telegram/email + FAQ
/legal/privacy         GDPR privacy policy
/legal/terms           Terms & conditions
/book/$profileId       Booking form (date, city, duration, language, contact, notes)
/book/$profileId/pay   Simulated deposit checkout (card / Apple Pay / Google Pay UI)
/book/confirmed/$id    Confirmation success screen
/login                 Admin login (email/password)
/_authenticated/admin              Dashboard overview + bookings list
/_authenticated/admin/profiles     CRUD profiles, photo upload, featured toggle
/_authenticated/admin/profiles/$id Edit profile + gallery management
```

Conversion guarantee: Home → Profile → Invite (booking form) = **3 clicks**.

## Backend (Lovable Cloud)

**Tables**

- `profiles_listing` — id, first_name, age, city, country, languages[], bio, interests[], availability_status, travel_available, featured, hero_image_url, created_at
- `profile_photos` — id, profile_id, url, sort_order
- `bookings` — id, profile_id, date, city, duration_hours, language_pref, contact_method, contact_value, notes, deposit_amount, status (pending/paid/confirmed), created_at
- `user_roles` — id, user_id, role enum('admin') _(separate table per security guidance)_
- `has_role(uuid, app_role)` security-definer function

**RLS**

- `profiles_listing` & `profile_photos`: public SELECT; INSERT/UPDATE/DELETE admin-only via `has_role`.
- `bookings`: public INSERT (anonymous inquiries allowed); SELECT/UPDATE admin-only.
- `user_roles`: SELECT own row; admin-only writes.

**Storage**

- `profile-photos` bucket (public read; admin-only write via RLS on `storage.objects`).

**Server functions** (`src/lib/*.functions.ts`)

- `createBooking` — public, Zod-validated insert
- `markBookingPaid` — public, simulated payment confirmation
- `adminUpsertProfile`, `adminDeleteProfile` — `requireSupabaseAuth` + admin role check

## Booking & checkout flow

1. **Invite** on profile card / page → `/book/$profileId` modal-style page.
2. Minimal form, inline Zod validation, autosaved to `localStorage` until submit.
3. Submit → creates `bookings` row (status=pending) → routes to `/book/$profileId/pay`.
4. Checkout shows deposit summary, secure-payment badges, progress indicator, three tabs (Card / Apple Pay / Google Pay) — all simulated with a 1.5s spinner.
5. Calls `markBookingPaid` → `/book/confirmed/$id` success screen with reference code.

## Conversion & UX details

- Sticky gold "Private Inquiry" button on every page; sticky bottom bar on mobile.
- Featured/availability badges, "recently viewed" (localStorage), favorites (localStorage), similar-profile recommendations.
- Loading skeletons, empty states, inline form errors, GDPR cookie banner.
- 18+ age-gate modal on first visit (localStorage).
- SEO: per-route `head()` with title/description/OG, JSON-LD `Organization` on home, semantic H1s, alt text, lazy images.

## Admin dashboard

- `/login` → Supabase email/password.
- Layout with sidebar (Overview, Profiles, Bookings).
- Profile editor: drag-drop photo upload to storage, languages/interests as chip inputs, availability + featured toggles.
- Bookings table: filter by status, mark confirmed, view details.
- Initial admin seeded by user assigning themselves the `admin` role after first signup (one-time SQL note shown post-signup).

## Technical notes

- **Stack:** TanStack Start (already configured) — not Next.js. Tailwind v4 tokens in `src/styles.css`. Framer Motion for animation. Shadcn for primitives, restyled to luxury tokens.
- **Images:** placeholder gradient blocks + `data-lov-image-placeholder` slots; user uploads real photos via admin.
- **Auth-protected loaders:** placed under `_authenticated/` layout to avoid SSR 401s.
- **No real payments:** simulated UI only; clearly internal — easy to swap for Stripe/Paddle later.

## Build order

1. Design tokens + fonts + global shell (header, animated menu, footer, cookie banner, age gate).
2. Enable Lovable Cloud, create schema + RLS + storage + seed 6 demo profiles.
3. Home page + Profiles directory + Profile detail.
4. Booking form + simulated checkout + confirmation.
5. Auth + admin dashboard (profiles CRUD, bookings).
6. About, Contact, Legal pages.
7. SEO metadata, polish pass, mobile QA.

Продолжаем и отвечаем на русском языке, сайт весь на русском
