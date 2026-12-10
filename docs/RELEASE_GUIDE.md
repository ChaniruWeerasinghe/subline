# Subline Release Guide

This document is the master guide for running Subline locally, building the standalone Windows executable, managing in-app software updates, and publishing releases to `Subline-PC-Releases`.

---

## Two-Repository Architecture

To keep source code private while allowing public website downloads and in-app auto-updates:

1. **Subline** (`https://github.com/ChaniruWeerasinghe/Subline`, Private): Holds the FastAPI backend (`app.py`), desktop wrapper (`desktop.py`), frontend (`static/`), website (`docs/`), and build configuration.
2. **Subline-PC-Releases** (`https://github.com/ChaniruWeerasinghe/Subline-PC-Releases`, Public): Public repository exclusively for hosting Windows `.exe` builds and the `latest.json` update manifest.

---

## Part 1: Local Development

1. Activate the virtual environment:
   ```powershell
   .\.venv\Scripts\activate
   ```
2. Run the desktop app:
   ```powershell
   .\.venv\Scripts\python.exe desktop.py
   ```
3. Or run the web server only:
   ```powershell
   .\.venv\Scripts\uvicorn.exe app:app --host 127.0.0.1 --port 8000
   ```

---

## Part 2: How to Build the Standalone Windows Executable

1. Bump the version in `app.py` (`APP_VERSION = "X.Y.Z"`).
2. Build `dist\Subline.exe` using PyInstaller:
   ```powershell
   .\.venv\Scripts\pyinstaller.exe --noconfirm --noconsole --onefile --add-data "static;static" --name Subline desktop.py
   ```
3. Optionally rename or copy `dist\Subline.exe` to `dist\Subline-vX.Y.Z.exe` for versioned archiving.

---

## Part 3: Software Update Manifest (`latest.json`)

The in-app updater checks `latest.json` from the latest release on `Subline-PC-Releases`:

```json
{
  "version": "X.Y.Z",
  "notes": "Release notes summary.",
  "pub_date": "2026-12-10T00:00:00Z",
  "url": "https://github.com/ChaniruWeerasinghe/Subline-PC-Releases/releases/download/vX.Y.Z/Subline.exe"
}
```

Write `latest.json` without a UTF-8 BOM:
```powershell
[System.IO.File]::WriteAllText("latest.json", $jsonContent, [System.Text.UTF8Encoding]::new($false))
```

---

## Part 4: Publish a New Release to `Subline-PC-Releases`

Upload `dist\Subline.exe` and `latest.json` to tag `vX.Y.Z` using the GitHub CLI:

```powershell
gh release create vX.Y.Z `
  "dist\Subline.exe" `
  "latest.json" `
  --repo ChaniruWeerasinghe/Subline-PC-Releases `
  --title "Subline vX.Y.Z" `
  --notes "Release notes summary." `
  --latest
```

---

## Part 5: Public Download Website

The static download page (`docs/index.html`) fetches the latest release metadata from:
`https://api.github.com/repos/ChaniruWeerasinghe/Subline-PC-Releases/releases/latest`

Users can visit the website and click **Download for Windows (.exe)** to get the newest `Subline.exe` directly without needing Python or technical setup.
