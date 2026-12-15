# Orbital Atlas — Live 3D Satellite Tracker

[![Deploy to GitHub Pages](https://github.com/mancap314/orbital-atlas/actions/workflows/deploy.yml/badge.svg)](https://github.com/mancap314/orbital-atlas/actions/workflows/deploy.yml)
[![Three.js](https://img.shields.io/badge/Three.js-0.170-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![satellite.js](https://img.shields.io/badge/SGP4-satellite.js%207-1f6feb)](https://github.com/shashwatak/satellite-js)
[![GitHub last commit](https://img.shields.io/github/last-commit/mancap314/orbital-atlas)](https://github.com/mancap314/orbital-atlas/commits/main)

Try the **[live app](https://mancap314.github.io/orbital-atlas/)** in your browser.

![Orbital Atlas Demo](assets/demo.webp)

An interactive **Three.js** and **SGP4 (`satellite.js`)** orbital visualization that tracks **10,000+ active satellites** around Earth in real time from space.

## Features

- **Real-Time SGP4 Web Worker (`src/propagator.worker.js`):** Offloads SGP4/SDP4 orbital propagation for 10,000+ satellites off the main thread using transferable `Float32Array` buffers.
- **Procedural Geographically Accurate 3D Earth (`src/earth.js`):** Renders real coastlines and borders from `world-atlas`, ocean specular glint, vivid continental biomes, night-side city lights, solar terminator synced to real Sun coordinates (`satellite.sunPos`), drifting cloud layer, and Fresnel atmosphere glow.
- **Articulated 3D Spacecraft Models (`src/models.js`):** Zoom in close or click **Inspect 3D** to orbit procedural 3D models (ISS/Space Station, Hubble/Science, GEO Comms, GNSS/MEO, Starlink/LEO) dynamically aligned to nadir and velocity vectors.
- **Ground-Station Pass Predictions:** Computes 24-hour overhead passes (`≥10°` elevation) off-thread with live Azimuth / Elevation / Slant Range look angles, horizon visibility footprint, green line-of-sight link beam, and one-click **Jump** to max elevation. Use presets or **Shift+Click** anywhere on Earth to relocate the ground station.
- **CelesTrak GP CSV Integration:** Automatically loads live CelesTrak `active` GP CSV snapshots refreshed every 4 hours via GitHub Actions (respecting [CelesTrak's usage policy](https://celestrak.org/usage-policy.php)), with built-in 10,000+ SGP4 orbital fallback and manual CSV upload.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm run preview
```

## GitHub Pages Deployment

The included `.github/workflows/deploy.yml` workflow automatically:
1. Fetches the latest CelesTrak `active` GP CSV (`FORMAT=csv`) every 4 hours and on push to `main`.
2. Builds the static Vite bundle (`dist/`) with relative paths (`base: './'`).
3. Deploys directly to GitHub Pages (enable **Settings → Pages → Source: GitHub Actions**).
