# MEP Code Finder

A private, installable lookup app for MEP engineers. Ask a plumbing, mechanical, fire or electrical
code question in plain English and get the code, edition and section number with a plain summary.

- **Verified answers** come only from code PDFs you upload yourself. The app shows the exact wording
  and a picture of the PDF page with the section highlighted. This part works offline.
- **"Check before use" answers** come from Claude, using your own Anthropic API key. They give the
  section number, a summary, a confidence level, sources and a link to the official free viewer,
  and never claim to be the code's wording.

No code text is bundled with the app. Uploaded PDFs, their search index, saved references and your
API key are stored only in the browser on your device (IndexedDB and localStorage).

## Files

| File | What it is |
|---|---|
| `index.html`, `app.js` | The app's screens: Ask, Result, My codes, Saved, Settings |
| `parse.js` | Splits a PDF's text into numbered sections and runs the keyword search |
| `ai.js` | Claude API calls with the official Anthropic TypeScript SDK (loaded from esm.sh) |
| pdf.js 3.11.174, jsPDF 2.5.1 | Loaded from cdnjs and kept for offline use by `sw.js` |
| `sw.js`, `manifest.webmanifest`, `icons/` | Makes it installable and usable offline |
| `demo-*.pdf` | Two short PDFs of made-up text, for trying the app |

## Build

There is no build step: the folder is the site.

## Host it

It is a static site: any HTTPS host works. On Vercel, import the folder as a project with no
framework, no build command and the folder itself as the output directory. HTTPS is required for
installing and for offline use.

## Install it

- **Android (Chrome):** open the site, tap the menu (three dots), then **Install app** or
  **Add to Home screen**.
- **PC (Chrome or Edge):** open the site and click the install icon at the right end of the address
  bar, or the **Install app** button in the app's header.
- **Android APK (optional):** once the site is live, a tool such as PWABuilder or Bubblewrap can wrap
  the same URL into an APK for sideloading or the Play Store.

## First use

1. Settings: paste your Anthropic API key (create one at platform.claude.com) and tap **Save key**,
   then **Test key**.
2. My codes: choose a code PDF you own, pick the code and edition, and tap **Read and index PDF**.
3. Ask: type a question.

Claude Opus 5.6 is the default model; Settings also offers Sonnet 5.6 and Haiku 5.5. Opus 5.6 needs
your Anthropic organization to allow 30-day data retention; if your organization uses zero data
retention, pick another model.
