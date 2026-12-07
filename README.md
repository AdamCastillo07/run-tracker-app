# Stride: run tracker for iPhone

Tracks distance (GPS), current and average pace, speed, cadence and **bounce** (vertical oscillation, in inches), with the **screen locked**.

## Before you start (once)
1. Install Node.js (LTS) from nodejs.org.
2. Unzip this folder, open a terminal in it, and run `npm install`.
3. Open `app.json` and change `"bundleIdentifier": "com.CHANGEME.stride"` to something unique to you, e.g. `com.yourname.stride`.

## Option A: you have a Mac (free)
1. Install Xcode from the Mac App Store and open it once. In Xcode › Settings › Accounts, sign in with your Apple ID.
2. On the iPhone, turn on Settings › Privacy & Security › Developer Mode (the phone restarts).
3. Plug the iPhone into the Mac and run:
   `npx expo run:ios --device --configuration Release`
   Pick your iPhone when asked. If Xcode asks for a "team", choose your Apple ID (Personal Team).
4. On the iPhone, trust the app: Settings › General › VPN & Device Management › your Apple ID › Trust.

With a free Apple ID the app stops opening after 7 days. Plug in and run step 3 again to renew it.

## Option B: no Mac (Apple Developer Program, $99/year)
1. Join the Apple Developer Program at developer.apple.com and make a free account at expo.dev.
2. Run:
   `npm install -g eas-cli`
   `eas login`
   `eas build --platform ios --auto-submit`
   Answer yes when it offers to set up credentials. The app is built in the cloud and sent to TestFlight.
3. Install the TestFlight app on your iPhone and install Stride from there.

## First run
- Allow location ("While Using the App" is enough) and Motion & Fitness when asked.
- Wait for the green GPS dot, press Start, then lock the phone. A blue pill in the status bar means GPS is recording.
- Carry the phone near your hips (waistband, belt, tight pocket) for accurate bounce.

## Files
- `src/core.ts`: GPS smoothing and distance, bounce and cadence maths (no phone code, so it can be tested anywhere)
- `src/engine.ts`: background GPS, motion sensor, saving runs
- `App.tsx`: the screen
