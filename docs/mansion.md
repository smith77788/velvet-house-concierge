# «Особняк» (`/mansion`)

The catalogue as a place. Entry: the card «Войти в особняк» on the home screen.

- **Gate.** The guest's own key with their Telegram first name. Telegram's
  biometrics (`WebApp.BiometricManager`, Bot API 7.2) open it where offered;
  otherwise holding the key for about a second, with haptic ticks. Asked once
  per session (`sessionStorage`).
- **Hall.** A far wall, a row of arched doors (one per profile) and the nearest
  candles move with the phone's tilt at different depths
  (`WebApp.DeviceOrientation`, Bot API 8.0; falls back to the browser event, then
  to a finger or the mouse). Full screen where Telegram allows it.
- **Time of day** follows the device clock: dawn, day, evening (candles), night.
  Private (closed catalogue) profiles stand in the night wing from 22:00 to 05:00;
  a guest without access sees a sealed door that leads to `/premium`.
- **Memory.** Favourites come first, doors already opened glow and move to the
  end; the list of opened doors stays on the device (`localStorage`).

Code: `src/lib/mansion.ts` (pure logic, tested), `src/lib/telegram-sensors.ts`,
`src/components/mansion/`, styles under «Особняк» in `src/styles.css`.

## Wings by status (part 2)

- **Галерея новых** — public profiles updated within 14 days, newest first. Open
  from Gold (`wingAccess`); below Gold a sealed door says how much is left and
  leads to `/privileges`.
- **Чёрный кабинет** — Black only: a gold door that opens the bot chat with the
  guest's manager. Others see it sealed.
- **Ночное крыло** — as before, 22:00–05:00.
- `/mansion?wing=new|study|night` opens the hall looking at that wing.
- Status comes from `getLoyaltyPage` (signed initData); without it all wings stay
  sealed.

## Sealed letters

The opt-in new-profile alert (`src/bot/profile-alerts.ts`) now arrives as a sealed
letter: the names sit under Telegram's spoiler until touched, the message comes
with the 🎉 effect (`SEAL_EFFECT_ID`; resent without it on a 400), and a button
leads into the mansion. Nobody new is written to.
