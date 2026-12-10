# Subline

Subline is a lightweight, single-purpose web application that extracts audio from Chinese YouTube videos (Mandarin or Cantonese) and translates the speech into synced English subtitles.

## Features

- Extracts audio directly from YouTube URLs using `yt-dlp`
- Transcribes and translates Chinese speech to English using `faster-whisper` (`small`, `medium`, or `large-v3`)
- Embedded YouTube player with live-synced English subtitles
- Clickable transcript lines to jump to any timestamp
- One-click `.srt` and `.vtt` subtitle export, plus plain text copy
- Light and Dark mode support

## Setup

1. Create and activate a Python virtual environment:
   ```bash
   python -m venv .venv
   .venv\Scripts\activate
   ```

2. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```

3. Run the server:
   ```bash
   uvicorn app:app --reload
   ```

4. Open `http://127.0.0.1:8000` in your browser.
