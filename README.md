# Pocketbook

A private personal-finance tracker that runs entirely in your browser (works as a phone or desktop app too).

- Import bank statements: CSV downloads (TD, Wealthsimple, most banks), PC Financial Mastercard PDF statements, and Money Manager exports.
- Transactions are categorized automatically (your rules, then your own history, then keyword guesses). Anything uncertain lands in **Review**.
- Duplicates and transfers between your own accounts are recognised, so you can re-import overlapping files safely.
- Your data stays on your device (IndexedDB). Optional sync to **your own private GitHub repo** with a fine-grained token, so phone and computer share the same data.

No build step: plain HTML/JS. Served from GitHub Pages.
