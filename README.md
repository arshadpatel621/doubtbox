<div align="center">

<img src="logo.png" alt="DoubtBox Logo" width="110">

# DoubtBox

**Ask doubts without fear. Teach without guessing.**

Anonymous, real-time classroom Q&A — teachers create a room in seconds,
students join via QR code and ask questions with zero judgement.

[![Live Demo](https://img.shields.io/badge/Live_Demo-doubtbox--39044.web.app-2563eb?style=for-the-badge&logo=firebase)](https://doubtbox-39044.web.app)
[![Hosted on Firebase](https://img.shields.io/badge/Firebase-Hosting-ffca28?style=for-the-badge&logo=firebase&logoColor=black)](https://firebase.google.com/products/hosting)
[![No Build Step](https://img.shields.io/badge/Build-None%20Required-22c55e?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/HTML)
[![Functions](https://img.shields.io/badge/Functions-Node%2020-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](functions/package.json)

<br>

<img src="public/og-image.png" alt="DoubtBox social preview — Ask Without Fear. Learn Without Limits." width="640">

</div>

<br>

**DoubtBox** removes the friction of asking questions in a classroom. A teacher
creates a temporary room, shares a QR code or class code, and students join
instantly — no accounts, no sign-up — and ask anonymously while the teacher
answers, marks doubts solved, and collects feedback from a live dashboard.

---

## Contents

- [How It Works](#how-it-works)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Run Locally](#run-locally)
- [Firebase Setup (Your Own Project)](#firebase-setup-your-own-project)
- [Deploy](#deploy)
- [Social Preview Image](#social-preview-image)
- [Project Structure](#project-structure)
- [Configuration](#configuration)
- [Security Model](#security-model)
- [Troubleshooting](#troubleshooting)

---

## How It Works

1. **Teacher** creates a class room with a name, password, and duration.
2. The room gets a short **Class ID**, a shareable link, and an auto-generated **QR code**.
3. **Students** scan the QR code (or open the link / enter the code manually) and join — no account needed.
4. Students ask doubts **anonymously**; the teacher sees them live and can answer, mark solved, or publish answers to the class.
5. When time runs out the room expires. Teachers can also request **class feedback** and export reports.

## Features

### For Teachers

- **Instant class creation** — room with custom duration and password in seconds
- **Live dashboard** — questions, answers, and solved states update in real time, no refresh
- **Easy sharing** — QR code, copyable class link, or one-tap WhatsApp share
- **Class management** — answer doubts, mark solved, publish/hide answers
- **Feedback requests** — ask the class for a rating + comments, then export to CSV
- **Class reports** — export questions/answers to CSV
- **Auto-expiration** — rooms stop accepting doubts when the timer ends; optional scheduled cleanup removes expired rooms

### For Students

- **Frictionless entry** — scan the teacher's QR code with the camera, tap an invite link, or type the class code
- **100% anonymous** — ask with zero fear of judgement; identity never shown to the class
- **Real-time answers** — visual feedback the moment a doubt is answered or marked solved
- **Class feedback** — quick-tap reactions or a detailed rating + comment form

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML5, CSS3 (glassmorphism UI, Inter font), Vanilla JavaScript — **no build step** |
| Backend | Firebase Firestore (real-time database) + Firebase Anonymous Auth |
| Hosting | Firebase Hosting, deployed via GitHub Actions (CI/CD) |
| QR | Generated in-browser; camera scanning via `html5-qrcode` |
| Optional cleanup | Cloud Functions (Node 20) scheduled job — Blaze plan |

## Prerequisites

| Tool | Needed for | Get it |
| --- | --- | --- |
| **Git** | Cloning the repo | [git-scm.com](https://git-scm.com/downloads) |
| **Node.js 18+** (20 recommended) | `npm run start` local server & Firebase CLI | [nodejs.org](https://nodejs.org) |
| **Firebase CLI** | Deploying your own project (or use `npx` form below) | `npm i -g firebase-tools` |
| **Python 3 + Pillow** | *(Optional)* regenerating the social preview image | `pip install Pillow` |
| A modern browser | Running the app (Chrome/Edge/Firefox/Safari) | — |

> The website itself has **no build step and no framework dependencies** — it
> is plain HTML/CSS/JS served as static files. `npm install` only installs the
> local dev server (`http-server`); production is served by Firebase Hosting.

## Quick Start

Run the app locally in under a minute. The committed Firebase config in
[`app.js`](app.js) points at the live DoubtBox project, so the local copy
talks to the same backend immediately:

```bash
# 1. Clone the repository
git clone https://github.com/arshadpatel621/doubtbox.git
cd doubtbox

# 2. Install dependencies (one time — installs the local http-server)
npm install

# 3. Start the app
npm run start

# 4. Open in your browser
# http://localhost:8080
```

> **Always serve over `http://localhost` or `https://` — never open `index.html`
> as a `file://` page.** QR camera scanning and Firebase Auth require a secure
> context; `localhost` counts as secure.

Then try it end-to-end: open the page → **I'm a Teacher** → create a room →
open a second browser/incognito window → **I'm a Student** → join with the
shown code (or scan its QR code) → ask a doubt and watch it appear live.

## Run Locally

| Method | Command | Notes |
| --- | --- | --- |
| **npm (standard)** | `npm install` (once), then `npm run start` | Serves the project root at `http://localhost:8080` via `http-server` (declared in `package.json` — no global install needed) |
| npx (no install) | `npx http-server -p 8080` | Downloads `http-server` on the fly |
| Python | `python -m http.server 8080` | Built-in on Windows/macOS/Linux (`python3` on some systems) |
| VS Code | Live Server extension → *Open with Live Server* | Right-click `index.html` |

Useful flags: `npx http-server -p 8080 -c-1` disables caching while
developing (you won't see stale `app.js`/`styles.css`).

## Firebase Setup (Your Own Project)

Skip this section if you are only running the existing DoubtBox project.
Do it when you want DoubtBox on **your own** Firebase project.

1. **Create a project** at [console.firebase.google.com](https://console.firebase.google.com)
   (enable Firestore Database when prompted).
2. **Enable Anonymous Auth** — Build → Authentication → Sign-in method →
   enable **Anonymous**. *(Without this, sign-in fails and the app cannot load classes.)*
3. **Register a Web App** — Project settings → *Your apps* → Web (`</>`) →
   copy the `firebaseConfig` values into the `firebase.initializeApp({...})`
   block at the top of [`app.js`](app.js):

   ```js
   firebase.initializeApp({
     apiKey: "<YOUR_API_KEY>",
     authDomain: "<YOUR_PROJECT_ID>.firebaseapp.com",
     projectId: "<YOUR_PROJECT_ID>",
     storageBucket: "<YOUR_PROJECT_ID>.appspot.com",
     messagingSenderId: "<YOUR_SENDER_ID>",
     appId: "<YOUR_APP_ID>"
   });
   ```

4. **Point the CLI at your project:**
   ```bash
   firebase login            # or: npx -y firebase-tools@latest login
   firebase use --add        # select your project (writes .firebaserc)
   ```
5. **Deploy Firestore rules first, then hosting:**
   ```bash
   firebase deploy --only firestore:rules
   firebase deploy --only hosting
   ```
6. **Authorized domains** — if you deploy to a custom domain, add it under
   Authentication → Settings → Authorized domains. `localhost` is allowed by default.

> **Teacher sessions:** teacher powers belong to the anonymous session
> (browser) that created the room. Reopening the dashboard works in the same
> browser; another device cannot claim teacher powers — that would require a
> Cloud Function to verify the room password server-side.

### Optional: automatic cleanup of expired rooms

Rooms expire in the app automatically. To also delete expired room documents
from Firestore on a schedule (requires the **Blaze** plan):

```bash
cd functions
npm install
cd ..
firebase deploy --only functions
```

## Deploy

### Option A — Firebase CLI (manual)

```bash
firebase login
firebase deploy --only firestore:rules   # first
firebase deploy --only hosting           # then the site

# no global install? use the npx form:
npx -y firebase-tools@latest deploy --only hosting --project doubtbox-39044
```

Live URL: **https://doubtbox-39044.web.app**

### Option B — GitHub Actions (automatic)

This repo already has workflows in [`.github/workflows/`](.github/workflows):
pushing to `main` deploys hosting automatically (~30 seconds); pull requests
get a Firebase preview channel.

```bash
git add .
git commit -m "Your update message"
git push origin main
```

## Social Preview Image

Link previews on WhatsApp, LinkedIn, Facebook, and X use
[`public/og-image.png`](public/og-image.png) — a 1200×630 card designed to
stay crisp in small thumbnails (big logo + name, minimal chat illustration,
navy/white, high contrast). Hosting serves the repo root, so the file's URL is
`https://doubtbox-39044.web.app/public/og-image.png`, referenced by the
absolute `og:image` / `twitter:image` tags in `index.html`.

Regenerate it after changing the tagline or branding:

```bash
pip install Pillow          # one time (Windows)  |  pip3 install Pillow (macOS/Linux)
python generate-og-image.py # writes public/og-image.png (1200x630)
npx -y firebase-tools@latest deploy --only hosting
```

After deploying a new preview, force platforms to re-scrape:
Facebook [Sharing Debugger](https://developers.facebook.com/tools/debug) →
*Scrape Again*; LinkedIn [Post Inspector](https://www.linkedin.com/post-inspector) → *Recheck*.
(A changed image URL also bypasses WhatsApp's cached preview automatically.)

## Project Structure

```text
doubtbox/
├── index.html              # Page + SEO / Open Graph / Twitter metadata
├── app.js                  # Firebase init, auth, rooms, QR, dashboard logic
├── styles.css              # Glassmorphism UI (Inter font)
├── logo.png                # DoubtBox logo (favicon + navbar + preview)
├── public/
│   └── og-image.png        # 1200×630 social link preview image
├── generate-og-image.py    # Regenerates public/og-image.png
├── package.json            # npm scripts ("start": http-server . -p 8080) + http-server dep
├── package-lock.json       # Locked dependency versions (commit this)
├── firebase.json           # Hosting (incl. og-image headers), Firestore, Functions config
├── firestore.rules         # Security rules — anonymous-auth identity model
├── .firebaserc             # Default Firebase project
└── functions/              # Optional scheduled cleanup of expired rooms
    ├── index.js
    ├── cleanup.js
    └── package.json        # Node 20
```

## Configuration

| File | What to edit |
| --- | --- |
| `app.js` (top) | `firebase.initializeApp({...})` — your project's web config |
| `.firebaserc` | `"default"` project id for CLI deploys |
| `index.html` `<head>` | Title, description, canonical URL, OG/Twitter tags, JSON-LD |
| `firebase.json` | Hosting contents/headers, rules file, functions source |
| `firestore.rules` | Who may read/write classes, questions, feedback, presence |

## Security Model

Every visitor is signed in anonymously (no login page), and the rules use
that identity:

- **Teacher** = the uid that created the room — only that session can answer,
  mark solved, request feedback, or read feedback (which contains USNs).
- **Student** = any signed-in uid in an active room — can ask questions and
  sees only their own questions plus teacher-published ones.
- The teacher uid **never appears in links/QR codes**, so holding a room link
  cannot grant teacher powers. There is no public listing of rooms.
- Everything not explicitly allowed is denied (`allow read, write: if false` catch-all).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Sign-in failed" / `auth/operation-not-allowed` | Enable **Anonymous** sign-in in Authentication → Sign-in method |
| `PERMISSION_DENIED` errors | Deploy rules: `firebase deploy --only firestore:rules`; check the class hasn't expired |
| QR scanner won't open / black camera | Serve over `https://` or `http://localhost` (not `file://`) and allow camera permission |
| Page loads but data never appears | Check you're using the project's config in `app.js` and that Firestore exists in the project |
| Stale JS/CSS while developing | Hard-refresh, or run `npx http-server -p 8080 -c-1` |
| `EADDRINUSE` port error (8080 taken) | Stop the other process, or run `npx http-server -p 8081` instead of `npm run start` |
| Social preview didn't update | Deploy hosting, then re-scrape (Sharing Debugger / Post Inspector) or share the new URL |
| Teacher dashboard lost on another device | Expected — teacher powers belong to the creating browser session; use *Re-join Dashboard* on the same browser |

---

<div align="center">

*Ask without fear. Learn without limits.*

Built with ❤️ for better education.

</div>
