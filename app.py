import os
import re
import sys
import json
import queue
import threading
import tempfile
import shutil
from pathlib import Path
from typing import Optional, List

# Ensure pip-installed NVIDIA CUDA 12 DLLs are discoverable on Windows
if sys.platform == "win32":
    nvidia_base = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if nvidia_base.exists():
        for bin_dir in nvidia_base.glob("*/bin"):
            os.environ["PATH"] = str(bin_dir) + os.pathsep + os.environ.get("PATH", "")
            if hasattr(os, "add_dll_directory"):
                try:
                    os.add_dll_directory(str(bin_dir))
                except OSError:
                    pass

from fastapi import FastAPI, HTTPException, UploadFile, File, Form
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, field_validator
import yt_dlp
from faster_whisper import WhisperModel

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
APP_VERSION = "1.0.3"

app = FastAPI(title="Subline", description="Chinese-to-English YouTube Subtitle Generator")

# Cache loaded Whisper models in memory to avoid reloading on every request
_model_cache: dict[str, WhisperModel] = {}

YOUTUBE_URL_PATTERN = re.compile(
    r"^(https?://)?(www\.)?(youtube\.com/(watch\?v=|shorts/|live/)|youtu\.be/)[\w\-]{11}"
)


class TranslateRequest(BaseModel):
    url: str
    model_size: str = "medium"
    language: str = "zh"
    dual_subtitles: bool = False
    groq_api_key: Optional[str] = None

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or not YOUTUBE_URL_PATTERN.match(cleaned):
            raise ValueError("Please enter a valid YouTube video URL.")
        return cleaned

    @field_validator("model_size")
    @classmethod
    def validate_model(cls, value: str) -> str:
        allowed = {"small", "medium", "large-v3"}
        if value not in allowed:
            raise ValueError(f"Model size must be one of: {', '.join(sorted(allowed))}")
        return value

    @field_validator("language")
    @classmethod
    def validate_language(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned or len(cleaned) > 10:
            raise ValueError("Invalid language code.")
        return cleaned


class SubtitleSegment(BaseModel):
    index: int
    start: float
    end: float
    text: str
    zh_text: Optional[str] = None


class TranslateResponse(BaseModel):
    video_id: str
    title: str
    duration: float
    detected_language: str
    segments: List[SubtitleSegment]
    srt: str
    vtt: str


def get_whisper_model(model_size: str, force_cpu: bool = False) -> WhisperModel:
    cache_key = f"{model_size}_{'cpu' if force_cpu else 'auto'}"
    if cache_key not in _model_cache:
        if force_cpu:
            _model_cache[cache_key] = WhisperModel(
                model_size, device="cpu", compute_type="int8"
            )
        else:
            try:
                _model_cache[cache_key] = WhisperModel(
                    model_size, device="auto", compute_type="auto"
                )
            except Exception:
                _model_cache[cache_key] = WhisperModel(
                    model_size, device="cpu", compute_type="int8"
                )
    return _model_cache[cache_key]


def format_timestamp_srt(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    hours, ms = divmod(ms, 3_600_000)
    minutes, ms = divmod(ms, 60_000)
    secs, ms = divmod(ms, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def format_timestamp_vtt(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    hours, ms = divmod(ms, 3_600_000)
    minutes, ms = divmod(ms, 60_000)
    secs, ms = divmod(ms, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}.{ms:03d}"


def build_srt(segments: List[SubtitleSegment]) -> str:
    lines = []
    for seg in segments:
        lines.append(str(seg.index))
        lines.append(f"{format_timestamp_srt(seg.start)} --> {format_timestamp_srt(seg.end)}")
        lines.append(seg.text)
        lines.append("")
    return "\n".join(lines)


def build_vtt(segments: List[SubtitleSegment]) -> str:
    lines = ["WEBVTT", ""]
    for seg in segments:
        lines.append(f"{format_timestamp_vtt(seg.start)} --> {format_timestamp_vtt(seg.end)}")
        lines.append(seg.text)
        lines.append("")
    return "\n".join(lines)


def extract_youtube_audio(url: str, output_dir: str) -> tuple[str, str, str, float]:
    ydl_opts = {
        "format": "bestaudio/best",
        "outtmpl": os.path.join(output_dir, "%(id)s.%(ext)s"),
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        video_id = info.get("id", "")
        title = info.get("title", "Untitled Video")
        duration = float(info.get("duration") or 0.0)
        filename = ydl.prepare_filename(info)
        if not os.path.exists(filename):
            raise FileNotFoundError("Audio file could not be downloaded from YouTube.")
        return filename, video_id, title, duration


@app.post("/api/translate", response_model=TranslateResponse)
async def translate_video(payload: TranslateRequest):
    temp_dir = tempfile.mkdtemp(prefix="subline_")
    try:
        try:
            audio_path, video_id, title, duration = extract_youtube_audio(
                payload.url, temp_dir
            )
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Failed to fetch YouTube audio: {str(exc)}",
            ) from exc

        try:
            model = get_whisper_model(payload.model_size)
            lang_arg: Optional[str] = None if payload.language == "auto" else payload.language

            raw_segments, info = model.transcribe(
                audio_path,
                language=lang_arg,
                task="translate",
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 500},
                beam_size=5,
            )

            segments: List[SubtitleSegment] = []
            for idx, seg in enumerate(raw_segments, start=1):
                text = seg.text.strip()
                if not text:
                    continue
                segments.append(
                    SubtitleSegment(
                        index=idx,
                        start=round(seg.start, 3),
                        end=round(seg.end, 3),
                        text=text,
                    )
                )

            if not segments:
                raise HTTPException(
                    status_code=422,
                    detail="No speech was detected in this video.",
                )

            return TranslateResponse(
                video_id=video_id,
                title=title,
                duration=duration,
                detected_language=getattr(info, "language", payload.language),
                segments=segments,
                srt=build_srt(segments),
                vtt=build_vtt(segments),
            )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=500,
                detail=f"Transcription failed: {str(exc)}",
            ) from exc
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)


def translate_with_groq(audio_path: str, api_key: str) -> List[SubtitleSegment]:
    import mimetypes
    import urllib.request
    import uuid

    boundary = f"----SublineBoundary{uuid.uuid4().hex}"
    filename = os.path.basename(audio_path)
    mime_type = mimetypes.guess_type(audio_path)[0] or "audio/mpeg"

    with open(audio_path, "rb") as f:
        file_data = f.read()

    parts = []
    for name, val in [("model", "whisper-large-v3"), ("response_format", "verbose_json")]:
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{val}\r\n".encode("utf-8")
        )
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: {mime_type}\r\n\r\n".encode("utf-8")
    )
    parts.append(file_data)
    parts.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(parts)

    req = urllib.request.Request(
        "https://api.groq.com/openai/v1/audio/translations",
        data=body,
        headers={
            "Authorization": f"Bearer {api_key.strip()}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "User-Agent": "Subline/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        rem_req = resp.headers.get("x-ratelimit-remaining-requests", "")
        reset_req = resp.headers.get("x-ratelimit-reset-requests", "")
        data = json.loads(resp.read().decode("utf-8"))

    segments: List[SubtitleSegment] = []
    for idx, seg in enumerate(data.get("segments", []), start=1):
        text = (seg.get("text") or "").strip()
        if text:
            start_t = float(seg.get("start", 0.0))
            end_t = float(seg.get("end", 0.0))
            word_count = len(text.split())
            max_expected = max(2.8, word_count * 0.45)
            if (end_t - start_t) > max_expected + 1.5:
                start_t = end_t - max_expected
            segments.append(
                SubtitleSegment(
                    index=idx,
                    start=round(start_t, 3),
                    end=round(end_t, 3),
                    text=text,
                )
            )
    return segments, {"remaining": rem_req, "reset": reset_req}


@app.post("/api/translate-stream")
async def translate_video_stream(payload: TranslateRequest):
    event_queue: queue.Queue = queue.Queue()

    def worker():
        temp_dir = tempfile.mkdtemp(prefix="subline_")
        try:
            event_queue.put({"type": "progress", "percent": 2, "stage": "Fetching YouTube video info..."})

            def ydl_hook(d):
                if d.get("status") == "downloading":
                    total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                    downloaded = d.get("downloaded_bytes") or 0
                    if total > 0:
                        pct = min(20, max(2, int((downloaded / total) * 18) + 2))
                        event_queue.put({"type": "progress", "percent": pct, "stage": "Downloading audio stream..."})

            ydl_opts = {
                "format": "bestaudio/best",
                "outtmpl": os.path.join(temp_dir, "%(id)s.%(ext)s"),
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "progress_hooks": [ydl_hook],
            }

            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(payload.url, download=True)
                video_id = info.get("id", "")
                title = info.get("title", "Untitled Video")
                duration = float(info.get("duration") or 0.0)
                audio_path = ydl.prepare_filename(info)
                if not os.path.exists(audio_path):
                    raise FileNotFoundError("Audio file could not be downloaded from YouTube.")

            groq_limits = None
            if payload.groq_api_key and payload.groq_api_key.strip():
                event_queue.put({"type": "progress", "percent": 40, "stage": "Translating via Groq Cloud (whisper-large-v3)..."})
                segments, groq_limits = translate_with_groq(audio_path, payload.groq_api_key)
                info_wh = None
            else:
                event_queue.put({"type": "progress", "percent": 22, "stage": f"Loading Whisper ({payload.model_size})..."})
                model_done = threading.Event()
                expected_mb = {"small": 500, "medium": 1500, "large-v3": 3000}.get(payload.model_size, 1500)
                hf_model_dir = Path.home() / ".cache" / "huggingface" / "hub" / f"models--Systran--faster-whisper-{payload.model_size}"

                def monitor_model_download():
                    import time
                    while not model_done.is_set():
                        if hf_model_dir.exists():
                            total_bytes = sum(f.stat().st_size for f in hf_model_dir.rglob("*") if f.is_file())
                            mb_done = int(total_bytes / (1024 * 1024))
                            mb_left = max(0, expected_mb - mb_done)
                            if mb_done < expected_mb:
                                event_queue.put({
                                    "type": "progress",
                                    "percent": 22,
                                    "stage": f"Downloading {payload.model_size}: {mb_done} MB / {expected_mb} MB ({mb_left} MB left)..."
                                })
                        time.sleep(0.8)

                monitor_thread = threading.Thread(target=monitor_model_download, daemon=True)
                monitor_thread.start()
                try:
                    model = get_whisper_model(payload.model_size)
                finally:
                    model_done.set()

                lang_arg: Optional[str] = None if payload.language == "auto" else payload.language

                event_queue.put({"type": "progress", "percent": 25, "stage": "Translating Chinese speech to English..."})
                try:
                    raw_segments, info_wh = model.transcribe(
                        audio_path,
                        language=lang_arg,
                        task="translate",
                        vad_filter=True,
                        vad_parameters={"threshold": 0.35, "min_silence_duration_ms": 200},
                        word_timestamps=True,
                        beam_size=5,
                    )
                    segments: List[SubtitleSegment] = []
                    idx = 1
                    for seg in raw_segments:
                        text = seg.text.strip()
                        if text:
                            start_t = seg.words[0].start if getattr(seg, "words", None) else seg.start
                            end_t = seg.words[-1].end if getattr(seg, "words", None) else seg.end
                            segments.append(
                                SubtitleSegment(
                                    index=idx,
                                    start=round(start_t, 3),
                                    end=round(end_t, 3),
                                    text=text,
                                )
                            )
                            idx += 1
                        if duration > 0:
                            pct = min(99, max(25, 25 + int((seg.end / duration) * 74)))
                            event_queue.put({"type": "progress", "percent": pct, "stage": "Translating Chinese speech to English..."})
                except Exception as exc:
                    if "cublas" in str(exc).lower() or "cuda" in str(exc).lower():
                        event_queue.put({"type": "progress", "percent": 25, "stage": "CUDA unavailable, switching to CPU..."})
                        model = get_whisper_model(payload.model_size, force_cpu=True)
                        raw_segments, info_wh = model.transcribe(
                            audio_path,
                            language=lang_arg,
                            task="translate",
                            vad_filter=True,
                            vad_parameters={"threshold": 0.35, "min_silence_duration_ms": 200},
                            beam_size=5,
                        )
                        segments = []
                        idx = 1
                        for seg in raw_segments:
                            text = seg.text.strip()
                            if text:
                                segments.append(
                                    SubtitleSegment(
                                        index=idx,
                                        start=round(seg.start, 3),
                                        end=round(seg.end, 3),
                                        text=text,
                                    )
                                )
                                idx += 1
                            if duration > 0:
                                pct = min(99, max(25, 25 + int((seg.end / duration) * 74)))
                                event_queue.put({"type": "progress", "percent": pct, "stage": "Translating Chinese speech to English..."})
                    else:
                        raise

            if not segments:
                raise ValueError("No speech was detected in this video.")

            if payload.dual_subtitles:
                event_queue.put({"type": "progress", "percent": 99, "stage": "Adding original Chinese subtitles..."})
                zh_raw, _ = model.transcribe(
                    audio_path,
                    language=lang_arg,
                    task="transcribe",
                    vad_filter=True,
                    vad_parameters={"min_silence_duration_ms": 500},
                    beam_size=5,
                )
                zh_list = [s.text.strip() for s in zh_raw if s.text.strip()]
                for i, seg in enumerate(segments):
                    if i < len(zh_list):
                        seg.zh_text = zh_list[i]

            result = TranslateResponse(
                video_id=video_id,
                title=title,
                duration=duration,
                detected_language=getattr(info_wh, "language", payload.language),
                segments=segments,
                srt=build_srt(segments),
                vtt=build_vtt(segments),
            )
            event_queue.put({"type": "done", "percent": 100, "data": result.model_dump(), "groq_limits": groq_limits})
        except Exception as exc:
            msg = str(exc).lower()
            if "unavailable" in msg or "private" in msg or "not available" in msg or "incomplete" in msg:
                friendly = "This YouTube video is unavailable, private, or the link is broken."
            elif "401" in msg or "unauthorized" in msg:
                friendly = "Your Groq API key looks invalid. Check it in Groq settings."
            elif "429" in msg or "rate" in msg:
                friendly = "Daily Groq limit reached. Switch Groq off to use Local Whisper."
            else:
                friendly = f"Something went wrong: {str(exc)}"
            event_queue.put({"type": "error", "detail": friendly})
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)
            event_queue.put(None)

    threading.Thread(target=worker, daemon=True).start()

    def event_stream():
        while True:
            item = event_queue.get()
            if item is None:
                break
            yield f"data: {json.dumps(item)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.get("/api/models-status")
async def models_status():
    hf_cache = Path.home() / ".cache" / "huggingface" / "hub"
    sizes = {"small": "~500 MB", "medium": "~1.5 GB", "large-v3": "~3.0 GB"}
    cached = {}
    for name in sizes:
        pattern = f"models--Systran--faster-whisper-{name}"
        cached[name] = (hf_cache / pattern).exists() if hf_cache.exists() else False

    device = "CPU"
    try:
        import ctranslate2
        if ctranslate2.get_cuda_device_count() > 0:
            device = "NVIDIA GPU"
    except Exception:
        pass

    return {"cached": cached, "sizes": sizes, "device": device}


@app.get("/api/recent")
async def get_recent():
    recent_file = Path.home() / ".subline" / "recent.json"
    if not recent_file.exists():
        return []
    try:
        return json.loads(recent_file.read_text(encoding="utf-8"))
    except Exception:
        return []


@app.post("/api/recent")
async def save_recent(items: List[dict]):
    recent_dir = Path.home() / ".subline"
    recent_dir.mkdir(parents=True, exist_ok=True)
    recent_file = recent_dir / "recent.json"
    recent_file.write_text(json.dumps(items[:8], ensure_ascii=False), encoding="utf-8")
    return {"status": "ok"}


@app.get("/api/glossary")
async def get_glossary():
    glossary_file = Path.home() / ".subline" / "glossary.json"
    if not glossary_file.exists():
        return []
    try:
        return json.loads(glossary_file.read_text(encoding="utf-8"))
    except Exception:
        return []


@app.post("/api/glossary")
async def save_glossary_api(items: List[dict]):
    subline_dir = Path.home() / ".subline"
    subline_dir.mkdir(parents=True, exist_ok=True)
    glossary_file = subline_dir / "glossary.json"
    glossary_file.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
    return {"status": "ok"}


@app.get("/api/config")
async def get_config():
    cfg_file = Path.home() / ".subline" / "config.json"
    if not cfg_file.exists():
        return {"groq_key": "", "welcomed": False}
    try:
        return json.loads(cfg_file.read_text(encoding="utf-8"))
    except Exception:
        return {"groq_key": "", "welcomed": False}


@app.post("/api/config")
async def save_config(cfg: dict):
    subline_dir = Path.home() / ".subline"
    subline_dir.mkdir(parents=True, exist_ok=True)
    cfg_file = subline_dir / "config.json"
    existing = {}
    if cfg_file.exists():
        try:
            existing = json.loads(cfg_file.read_text(encoding="utf-8"))
        except Exception:
            existing = {}
    existing.update(cfg)
    cfg_file.write_text(json.dumps(existing, ensure_ascii=False), encoding="utf-8")
    return {"status": "ok"}


@app.post("/api/playlist")
async def get_playlist(payload: dict):
    url = (payload.get("url") or "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="Playlist URL is required.")
    try:
        ydl_opts = {"extract_flat": True, "quiet": True, "no_warnings": True}
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
            entries = info.get("entries") or []
            items = []
            for e in entries[:30]:
                vid = e.get("id")
                if vid:
                    items.append({
                        "title": e.get("title") or f"Episode {len(items) + 1}",
                        "url": f"https://www.youtube.com/watch?v={vid}",
                        "video_id": vid,
                    })
            return {"title": info.get("title", "Playlist"), "items": items}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to load playlist: {exc}") from exc


@app.post("/api/translate-file")
async def translate_local_file(
    file: UploadFile = File(...),
    model_size: str = Form("medium"),
    language: str = Form("zh"),
    groq_api_key: Optional[str] = Form(None),
):
    temp_dir = tempfile.mkdtemp(prefix="subline_file_")
    try:
        file_path = os.path.join(temp_dir, file.filename or "video.mp4")
        with open(file_path, "wb") as f:
            while chunk := await file.read(1024 * 1024):
                f.write(chunk)

        if groq_api_key and groq_api_key.strip():
            segments, _ = translate_with_groq(file_path, groq_api_key)
        else:
            model = get_whisper_model(model_size)
            lang_arg = None if language == "auto" else language
            raw_segments, _ = model.transcribe(
                file_path,
                language=lang_arg,
                task="translate",
                vad_filter=True,
                vad_parameters={"threshold": 0.35, "min_silence_duration_ms": 200},
                word_timestamps=True,
                beam_size=5,
            )
            segments = []
            for idx, seg in enumerate(raw_segments, start=1):
                text = seg.text.strip()
                if text:
                    start_t = seg.words[0].start if getattr(seg, "words", None) else seg.start
                    end_t = seg.words[-1].end if getattr(seg, "words", None) else seg.end
                    segments.append(SubtitleSegment(index=idx, start=round(start_t, 3), end=round(end_t, 3), text=text))

        if not segments:
            raise HTTPException(status_code=422, detail="No speech detected in this file.")

        return TranslateResponse(
            video_id="local",
            title=file.filename or "Local Video",
            duration=segments[-1].end,
            detected_language=language,
            segments=segments,
            srt=build_srt(segments),
            vtt=build_vtt(segments),
        )
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)


@app.get("/api/check-update")
async def check_update():
    import urllib.request
    manifest_url = "https://github.com/ChaniruWeerasinghe/Subline-PC-Releases/releases/latest/download/latest.json"
    try:
        req = urllib.request.Request(manifest_url, headers={"User-Agent": "Subline/1.0"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        latest = str(data.get("version", APP_VERSION)).lstrip("v")
        has_update = tuple(int(x) for x in latest.split(".")) > tuple(int(x) for x in APP_VERSION.split("."))
        return {
            "current_version": APP_VERSION,
            "latest_version": latest,
            "has_update": has_update,
            "notes": data.get("notes", ""),
            "url": data.get("url", ""),
        }
    except Exception:
        return {
            "current_version": APP_VERSION,
            "latest_version": APP_VERSION,
            "has_update": False,
            "notes": "",
            "url": "",
        }


@app.get("/api/download-update")
async def download_update(url: str):
    import urllib.request

    def stream_download():
        try:
            temp_dir = tempfile.mkdtemp(prefix="subline_upd_")
            dest_path = os.path.join(temp_dir, "Subline-Setup.exe")
            req = urllib.request.Request(url, headers={"User-Agent": "Subline/1.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                total = int(resp.headers.get("Content-Length") or 0)
                downloaded = 0
                chunk_size = 256 * 1024
                with open(dest_path, "wb") as f:
                    while True:
                        chunk = resp.read(chunk_size)
                        if not chunk:
                            break
                        f.write(chunk)
                        downloaded += len(chunk)
                        mb_done = round(downloaded / (1024 * 1024), 1)
                        mb_total = round(total / (1024 * 1024), 1) if total > 0 else 0
                        pct = min(99, int((downloaded / total) * 100)) if total > 0 else 50
                        yield f"data: {json.dumps({'type': 'progress', 'percent': pct, 'mb_done': mb_done, 'mb_total': mb_total})}\n\n"

            yield f"data: {json.dumps({'type': 'done', 'percent': 100, 'path': dest_path})}\n\n"
            import subprocess
            import time
            subprocess.Popen([dest_path], close_fds=True)
            time.sleep(0.5)
            os._exit(0)
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'detail': str(exc)})}\n\n"

    return StreamingResponse(stream_download(), media_type="text/event-stream")


@app.get("/api/health")
async def health_check():
    return {"status": "ok"}


if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
async def serve_index():
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        return PlainTextResponse("Subline frontend not found.", status_code=404)
    return FileResponse(str(index_path))
