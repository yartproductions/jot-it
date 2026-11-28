# Jot-It!

A calm, pixel-art helper for forgetful brains. Live at **https://yartproductions.github.io/jot-it/**.

- **Today:** shows free time *forwards* ("free for 55 min, then start getting ready at 2:15") instead of making you wait for 3:00, and suggests one thing that fits.
- **Jot:** get a thought out of your head in one go, with an optional reminder.
- **Plans:** say when something starts, how long getting ready and travel take, and Jot-It! does the backwards maths.
- **Routines:** start from a template, run one step at a time with a visual timer. After a few runs it suggests better times (you approve each one), and it can shift a routine slowly toward a new time.
- **Find It:** "where did I put…"
- **Trackpad:** push a direction to move, press to pick, keep pushing to repeat. You can always tap the screen too.

Everything is saved on your device only.

## iPhone app (`ios/`)

The app wraps the site and adds the parts a website can't do reliably on iPhone:
- **Reminders scheduled by iOS itself:** they fire with the app closed. They repeat until you tap **Done**, get firmer if ignored, and **Snooze** asks again in 10 minutes. Done and Snooze work right from the notification.
- Haptic clicks for the trackpad.

Build: double-click `ios/setup-mac.command`, pick your team in Xcode, plug in the iPhone and press ▶ Run. Website changes go live when they're merged; only native changes (anything in `ios/`) need a rebuild.

## Tests

```
python3 tests/app.py      # walks every screen
python3 tests/native.py   # the page ↔ iPhone app connection
```
