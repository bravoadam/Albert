# Albert

Mock paper-trading dashboard. All balances, positions, and P&L are fake. There is no real money, and the page cannot place orders or hold wallets or keys.

Open the GitHub Pages site, or open `index.html` from this folder. The page loads two files from the same directory:

- `ledger.json` — cash, open positions, closed trades, and equity history
- `notes.json` — sentiment notes and the market read

Those files change only when a commit that updates them is pushed. The browser re-fetches both about every 30 seconds with a cache-busting query string, and polls the public Hyperliquid info API (`https://api.hyperliquid.xyz/info`) about every 5 seconds for live prices.

## GitHub Pages

This repo is meant to be served as-is from the root of `main` (no build). After the files are on `main`, turn Pages on once:

**Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `/ (root)` → Save.**

The project site is [https://bravoadam.github.io/Albert/](https://bravoadam.github.io/Albert/). `.nojekyll` is here so GitHub serves the files without running Jekyll.
