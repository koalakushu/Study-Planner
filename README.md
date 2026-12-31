# Study-Planner

A free planner for school weeks. No accounts, no API keys, no build step. Served by GitHub Pages.

## Files
| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The four tabs and five designs |
| `engine.js` | Dates, repeats, holidays, scheduling, calendar parsing (no DOM) |
| `sw.js`, `manifest.webmanifest`, `icon-*.png` | Installable offline app |
| `schools-v2.json`, `schools-manifest-v2.json` | Small starter school list (4 states, holiday dates incomplete) |
| `test.js` | Engine tests: `node test.js` |

## Deploying
Change `VERSION` in `sw.js` on every deploy, then push to `main`.

## Limits
Data stays in the browser unless exported or sent with Live Transfer. Live Transfer needs both devices open and
may fail on school Wi-Fi. Videos stay on the recording device. The site cannot block apps.
