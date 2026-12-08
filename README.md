# Pitch Guesser

Pitch Guesser is a browser-based baseball pitch-recognition practice game. It
shows a pitch and lets players guess its name aloud using speech recognition.
The app gives immediate feedback and presents another challenge after a correct
guess.

## Milestone release notes

### Milestone 1 — October 21

- Built the initial Ionic React app and added the speech-recognition hook.
- Added pitch-name vocabulary and matching for most of the pitch types.
- Added a randomized pitch challenge, pitch illustrations, and the beginnings
  of a video catalog.
- Added early matching tests. Some pitch names, including two-seam and
  four-seam fastballs, still needed refinement.

### Milestone 2 — November 2

- Added correct/incorrect guess classification and clearer check/X feedback.
- Improved the microphone-off state and its controls.

### Milestone 3 — November 16

- Fixed pitch-matcher and missing-image issues, and added the prototype
  write-up.
- Refined the interface to align with the wireframe.
- Replaced pitch illustrations in the game with pitch videos, corrected video
  links, and expanded the video catalog.
- Added a usability test plan and supporting documentation.

### Milestone 4 — December 7

- Added dark mode and a general-guessing mode for fastball, breaking-ball, and
  offspeed categories.
- Improved browser and speech-recognition error messaging and fixed audio
  recording issues.
- Updated the app title and branding, expanded automated tests, and added more
  pitch videos.

## Run locally

The application is in [`myApp/`](./myApp). It requires Node.js and npm.

```bash
cd myApp
npm install
npm run dev
```

Open the local URL printed by Vite. Speech recognition requires microphone
permission and a supported browser with an internet connection; use localhost
or HTTPS. See [`docs/speech-to-text-tutorial.md`](./docs/speech-to-text-tutorial.md)
for more information.

## Development commands

Run these from `myApp/`:

```bash
npm run build       # Type-check and create a production build
npm run test.unit   # Run unit tests
npm run test.e2e    # Run Cypress end-to-end tests
npm run lint        # Run ESLint
```

## Project documentation

- [Prototype write-up](./docs/prototype-writeup.txt)
- [Speech-to-text tutorial](./docs/speech-to-text-tutorial.md)
- [Usability test plan](./docs/usability-test-plan.md)
