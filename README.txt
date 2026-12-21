Animal Restaurant Takeout Photo Review Checklist (PWA)
======================================================

Included files:
- index.html    : Main checklist web app
- manifest.json : Web App Manifest for standalone installation
- sw.js         : Service Worker for offline caching of the app and item images
- icon.svg      : App icon for desktop/home screen shortcuts

How to install as an app:
Browsers require PWAs to be served over HTTPS or http://localhost (rather than file:///) in order to register the Service Worker and show the install prompt.

1. Extract all 4 files into a single folder.
2. Serve the folder locally or host it on any static host (GitHub Pages, Netlify, Cloudflare Pages, Vercel, etc.):
   - Quick local test with Python:
     python3 -m http.server 8080
     Then open http://localhost:8080 in Chrome or Edge.
3. Click the "Install App" button in the top-right header (or the install icon in your browser's address bar).
