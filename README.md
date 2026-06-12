# One-Click Audio Enhancer

A simple online tool for cleaning, leveling, and polishing voice recordings.

## Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000` to view the app.

## Current Scope

- Upload an audio file in the browser
- Preview the selected file
- Show basic file details
- Stub the enhancement flow for the upcoming processing backend

## Next Steps

- Add real upload handling
- Connect `/api/enhance` to an audio processing worker
- Add loudness/noise analysis
- Return enhanced preview and download files
