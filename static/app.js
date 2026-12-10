(() => {
  "use strict";

  const YOUTUBE_REGEX = /^(https?:\/\/)?(www\.)?(youtube\.com\/(watch\?v=|shorts\/|live\/)|youtu\.be\/)[\w\-]{11}/;

  const state = {
    player: null,
    ytReady: false,
    syncTimer: null,
    segments: [],
    srt: "",
    vtt: "",
    title: "subtitles",
    recent: [],
    toastTimer: null,
    abortController: null,
    modelStatus: { cached: {}, sizes: {}, device: "CPU" },
    subtitleFontSize: 16,
    syncOffset: 0,
    dualSubtitles: false,
    glossary: [],
    groqKey: "",
    groqEnabled: false,
  };

  // DOM Elements
  const themeToggle = document.getElementById("themeToggle");
  const sunIcon = document.getElementById("themeIconSun");
  const moonIcon = document.getElementById("themeIconMoon");
  const form = document.getElementById("translateForm");
  const searchPill = document.querySelector(".search-pill");
  const urlInput = document.getElementById("youtubeUrl");
  const urlWarning = document.getElementById("urlWarning");
  const submitBtn = document.getElementById("submitBtn");
  const btnLabel = submitBtn.querySelector(".btn-label");
  const btnSpinner = submitBtn.querySelector(".btn-spinner");
  const progressBar = document.getElementById("progressBar");
  const progressText = document.getElementById("progressText");
  const progressPercent = document.getElementById("progressPercent");
  const progressFill = document.getElementById("progressFill");
  const cancelBtn = document.getElementById("cancelBtn");
  const heroEmpty = document.getElementById("heroEmpty");
  const playerStage = document.getElementById("playerStage");
  const playerContainer = document.getElementById("playerContainer");
  const liveSubtitleBox = document.getElementById("liveSubtitleBox");
  const liveSubtitleText = document.getElementById("liveSubtitleText");
  const subtitleControlsBar = document.getElementById("subtitleControlsBar");
  const posToggleBtn = document.getElementById("posToggleBtn");
  const styleToggleBtn = document.getElementById("styleToggleBtn");
  const dualToggleBtn = document.getElementById("dualToggleBtn");
  const glossaryBtn = document.getElementById("glossaryBtn");
  const glossaryModal = document.getElementById("glossaryModal");
  const glossaryFind = document.getElementById("glossaryFind");
  const glossaryReplace = document.getElementById("glossaryReplace");
  const glossaryAddBtn = document.getElementById("glossaryAddBtn");
  const glossaryList = document.getElementById("glossaryList");
  const glossaryCloseBtn = document.getElementById("glossaryCloseBtn");
  const fullscreenBtn = document.getElementById("fullscreenBtn");
  const toggleTranscriptBtn = document.getElementById("toggleTranscriptBtn");
  const fontDownBtn = document.getElementById("fontDownBtn");
  const fontUpBtn = document.getElementById("fontUpBtn");
  const syncBackBtn = document.getElementById("syncBackBtn");
  const syncFwdBtn = document.getElementById("syncFwdBtn");
  const heroFooter = document.getElementById("heroFooter");
  const badgeDuration = document.getElementById("badgeDuration");
  const badgeLang = document.getElementById("badgeLang");
  const badgeModel = document.getElementById("badgeModel");
  const badgeHardware = document.getElementById("badgeHardware");
  const consentModal = document.getElementById("consentModal");
  const consentMessage = document.getElementById("consentMessage");
  const consentCancelBtn = document.getElementById("consentCancelBtn");
  const consentConfirmBtn = document.getElementById("consentConfirmBtn");
  const workspaceSection = document.getElementById("workspaceSection");
  const videoTitleEl = document.getElementById("videoTitle");
  const segmentCountEl = document.getElementById("segmentCount");
  const transcriptListEl = document.getElementById("transcriptList");
  const recentListEl = document.getElementById("recentList");
  const downloadSrtBtn = document.getElementById("downloadSrtBtn");
  const downloadVttBtn = document.getElementById("downloadVttBtn");
  const copyTextBtn = document.getElementById("copyTextBtn");
  const toastEl = document.getElementById("toast");

  // Theme Management
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    if (theme === "dark") {
      sunIcon.classList.add("hidden");
      moonIcon.classList.remove("hidden");
    } else {
      sunIcon.classList.remove("hidden");
      moonIcon.classList.add("hidden");
    }
    try {
      localStorage.setItem("subline_theme", theme);
    } catch {
      // Ignore storage errors
    }
  }

  function initTheme() {
    let saved = "dark";
    try {
      saved = localStorage.getItem("subline_theme") || "dark";
    } catch {
      saved = "dark";
    }
    applyTheme(saved);
  }

  themeToggle.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  });

  // Custom Dropdowns
  function initCustomSelects() {
    const selects = document.querySelectorAll(".custom-select");
    selects.forEach((select) => {
      const trigger = select.querySelector(".custom-select-trigger");
      const label = select.querySelector(".custom-select-label");
      const menu = select.querySelector(".custom-select-menu");
      const options = menu.querySelectorAll("li[role='option']");
      const searchInput = menu.querySelector(".select-search-input");

      if (searchInput) {
        searchInput.addEventListener("click", (e) => e.stopPropagation());
        searchInput.addEventListener("input", () => {
          const q = searchInput.value.trim().toLowerCase();
          options.forEach((opt) => {
            opt.classList.toggle("hidden", !opt.textContent.toLowerCase().includes(q));
          });
        });
      }

      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = select.classList.contains("open");
        closeAllSelects();
        if (!isOpen) {
          select.classList.add("open");
          menu.classList.remove("hidden");
          trigger.setAttribute("aria-expanded", "true");
        }
      });

      options.forEach((option) => {
        option.addEventListener("click", () => {
          options.forEach((o) => o.classList.remove("selected"));
          option.classList.add("selected");
          select.dataset.value = option.dataset.value;
          label.textContent = option.textContent.split(" (")[0];
          closeAllSelects();
        });
      });
    });

    document.addEventListener("click", closeAllSelects);
  }

  function closeAllSelects() {
    document.querySelectorAll(".custom-select").forEach((select) => {
      select.classList.remove("open");
      select.querySelector(".custom-select-menu").classList.add("hidden");
      select.querySelector(".custom-select-trigger").setAttribute("aria-expanded", "false");
    });
  }

  // Toast Notification
  function showToast(message, isError = false) {
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
    }
    toastEl.textContent = message;
    toastEl.classList.toggle("error", isError);
    toastEl.classList.remove("hidden");
    state.toastTimer = setTimeout(() => {
      toastEl.classList.add("hidden");
    }, 4000);
  }

  function extractVideoId(url) {
    const match = url.match(/(?:v=|youtu\.be\/|shorts\/|live\/)([\w\-]{11})/);
    return match ? match[1] : null;
  }

  // Real-time URL Validation + Instant Video Preview
  function validateUrlInput() {
    const val = urlInput.value.trim();
    if (!val) {
      searchPill.classList.remove("invalid");
      urlWarning.classList.add("hidden");
      urlWarning.textContent = "";
      return false;
    }
    if (!YOUTUBE_REGEX.test(val)) {
      searchPill.classList.add("invalid");
      urlWarning.textContent = "Enter a valid YouTube URL (e.g. https://www.youtube.com/watch?v=...).";
      urlWarning.classList.remove("hidden");
      return false;
    }
    searchPill.classList.remove("invalid");
    urlWarning.classList.add("hidden");
    urlWarning.textContent = "";

    const vid = extractVideoId(val);
    if (vid && state.segments.length === 0) {
      localVideoPlayer?.pause();
    localVideoPlayer?.classList.add("hidden");
    document.getElementById("ytPlayer")?.classList.remove("hidden");

    heroEmpty.classList.add("hidden");
      playerStage.classList.remove("hidden");
      loadYouTubePlayer(vid);
    }
    return true;
  }

  urlInput.addEventListener("input", validateUrlInput);
  urlInput.addEventListener("blur", validateUrlInput);

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  window.onYouTubeIframeAPIReady = () => {
    state.ytReady = true;
  };

  function loadYouTubePlayer(videoId) {
    if (state.syncTimer) {
      clearInterval(state.syncTimer);
      state.syncTimer = null;
    }

    if (state.player && typeof state.player.loadVideoById === "function") {
      state.player.loadVideoById(videoId);
      startSubtitleSync();
      return;
    }

    if (window.YT && window.YT.Player) {
      state.player = new window.YT.Player("ytPlayer", {
        videoId,
        playerVars: { controls: 0, disablekb: 1, rel: 0, modestbranding: 1, iv_load_policy: 3 },
        events: {
          onReady: () => startSubtitleSync(),
          onStateChange: (e) => {
            startSubtitleSync();
            updatePlayIcon(e.data === 1);
          },
        },
      });
      startSubtitleSync();
    }
  }

  function startSubtitleSync() {
    if (state.syncTimer) clearInterval(state.syncTimer);
    state.syncTimer = setInterval(() => {
      if (!state.player || typeof state.player.getCurrentTime !== "function") return;
      const currentTime = state.player.getCurrentTime() + state.syncOffset;
      let activeIndex = -1;

      for (let i = 0; i < state.segments.length; i++) {
        const seg = state.segments[i];
        if (currentTime >= seg.start && currentTime <= seg.end) {
          activeIndex = i;
          break;
        }
      }

      const items = transcriptListEl.querySelectorAll(".transcript-item");
      items.forEach((el, idx) => {
        const isActive = idx === activeIndex;
        el.classList.toggle("active", isActive);
        if (isActive && !workspaceSection.classList.contains("hidden")) {
          el.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });

      if (activeIndex !== -1) {
        const seg = state.segments[activeIndex];
        const enText = applyGlossary(seg.text);
        if (state.dualSubtitles && seg.zh_text) {
          liveSubtitleText.innerHTML = `<div class="live-subtitle-zh"></div><div></div>`;
          liveSubtitleText.children[0].textContent = seg.zh_text;
          liveSubtitleText.children[1].textContent = enText;
        } else {
          liveSubtitleText.textContent = enText;
        }
      } else if (state.segments.length > 0 && currentTime < state.segments[0].start) {
        liveSubtitleText.innerHTML = '<span class="live-subtitle-placeholder">Waiting for dialogue...</span>';
      } else {
        liveSubtitleText.innerHTML = '<span class="live-subtitle-placeholder">...</span>';
      }
    }, 80);
  }

  function renderTranscript(segments) {
    transcriptListEl.innerHTML = "";
    segments.forEach((seg) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "transcript-item";
      btn.innerHTML = `
        <span class="transcript-time">${formatTime(seg.start)}</span>
        <span class="transcript-text"></span>
      `;
      btn.querySelector(".transcript-text").textContent = seg.text;
      btn.addEventListener("click", () => {
        if (state.player && typeof state.player.seekTo === "function") {
          state.player.seekTo(seg.start, true);
          state.player.playVideo();
        }
      });
      transcriptListEl.appendChild(btn);
    });
  }

  function renderRecentList() {
    if (!state.recent.length) {
      recentListEl.innerHTML = '<div class="recent-empty">No recent translations yet</div>';
      return;
    }
    recentListEl.innerHTML = "";
    state.recent.forEach((item) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "recent-card";
      card.innerHTML = `
        <div class="recent-card-title"></div>
        <div class="recent-card-meta">${formatTime(item.duration)} • ${item.segments.length} lines</div>
      `;
      card.querySelector(".recent-card-title").textContent = item.title;
      card.addEventListener("click", () => applyResult(item, item.modelSize || "medium"));
      recentListEl.appendChild(card);
    });
  }

  async function loadRecentFromStorage() {
    try {
      const res = await fetch("/api/recent");
      if (res.ok) {
        state.recent = await res.json();
        renderRecentList();
        return;
      }
    } catch {
      // Fallback to localStorage
    }
    try {
      const raw = localStorage.getItem("subline_recent");
      if (raw) {
        state.recent = JSON.parse(raw);
        renderRecentList();
      }
    } catch {
      state.recent = [];
    }
  }

  function addRecentItem(data) {
    state.recent = [data, ...state.recent.filter((r) => r.video_id !== data.video_id)].slice(0, 5);
    try {
      localStorage.setItem("subline_recent", JSON.stringify(state.recent));
    } catch {
      // Ignore quota errors
    }
    fetch("/api/recent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.recent),
    }).catch(() => {});
    renderRecentList();
  }

  function applyResult(data, modelSize) {
    state.segments = data.segments || [];
    state.srt = data.srt || "";
    state.vtt = data.vtt || "";
    state.title = data.title || "subtitles";

    badgeDuration.textContent = formatTime(data.duration);
    badgeLang.textContent = `${(data.detected_language || "ZH").toUpperCase()} → EN`;
    badgeModel.textContent = `Whisper ${modelSize}`;

    videoTitleEl.textContent = state.title;
    segmentCountEl.textContent = `${state.segments.length} subtitle lines`;

    localVideoPlayer?.pause();
    localVideoPlayer?.classList.add("hidden");
    document.getElementById("ytPlayer")?.classList.remove("hidden");

    heroEmpty.classList.add("hidden");
    playerStage.classList.remove("hidden");
    liveSubtitleBox.classList.remove("hidden");
    customControls?.classList.remove("hidden");
    heroFooter.classList.remove("hidden");
    workspaceSection.classList.add("hidden");
    toggleTranscriptBtn.textContent = "Show Transcript";

    renderTranscript(state.segments);
    loadYouTubePlayer(data.video_id);
  }

  function updateProgress(percent, stage) {
    const clamped = Math.max(0, Math.min(100, percent));
    progressFill.style.width = `${clamped}%`;
    progressPercent.textContent = `${clamped}%`;
    if (stage) progressText.textContent = stage;
  }

  function setLoading(isLoading) {
    submitBtn.disabled = isLoading;
    btnLabel.textContent = isLoading ? "Working..." : "Translate";
    btnSpinner.classList.toggle("hidden", !isLoading);
    progressBar.classList.toggle("hidden", !isLoading);
    if (isLoading) {
      updateProgress(0, "Starting...");
    }
  }

  function askDownloadConsent(modelSize) {
    const sizeLabel = (state.modelStatus.sizes && state.modelStatus.sizes[modelSize]) || "~1.5 GB";
    consentMessage.textContent = `The Whisper "${modelSize}" model (${sizeLabel}) is not cached on your device yet. Download it once now?`;
    consentModal.classList.remove("hidden");

    return new Promise((resolve) => {
      const cleanup = (result) => {
        consentModal.classList.add("hidden");
        consentConfirmBtn.removeEventListener("click", onConfirm);
        consentCancelBtn.removeEventListener("click", onCancel);
        resolve(result);
      };
      const onConfirm = () => cleanup(true);
      const onCancel = () => cleanup(false);
      consentConfirmBtn.addEventListener("click", onConfirm);
      consentCancelBtn.addEventListener("click", onCancel);
    });
  }

  cancelBtn.addEventListener("click", () => {
    if (state.abortController) {
      state.abortController.abort();
      state.abortController = null;
      setLoading(false);
      showToast("Translation cancelled.");
    }
  });

  fontDownBtn.addEventListener("click", () => {
    state.subtitleFontSize = Math.max(12, state.subtitleFontSize - 2);
    liveSubtitleText.style.fontSize = `${state.subtitleFontSize}px`;
  });

  fontUpBtn.addEventListener("click", () => {
    state.subtitleFontSize = Math.min(26, state.subtitleFontSize + 2);
    liveSubtitleText.style.fontSize = `${state.subtitleFontSize}px`;
  });

  syncBackBtn.addEventListener("click", () => {
    state.syncOffset = Math.round((state.syncOffset - 0.5) * 10) / 10;
    showToast(`Subtitle timing: ${state.syncOffset > 0 ? "+" : ""}${state.syncOffset}s`);
  });

  syncFwdBtn.addEventListener("click", () => {
    state.syncOffset = Math.round((state.syncOffset + 0.5) * 10) / 10;
    showToast(`Subtitle timing: ${state.syncOffset > 0 ? "+" : ""}${state.syncOffset}s`);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!validateUrlInput()) {
      urlInput.focus();
      showToast("Please enter a valid YouTube video URL.", true);
      return;
    }

    const url = urlInput.value.trim();
    const language = document.getElementById("languageSelect").dataset.value || "zh";
    const modelSize = document.getElementById("modelSelect").dataset.value || "medium";

    if (state.modelStatus.cached && state.modelStatus.cached[modelSize] === false) {
      const allowed = await askDownloadConsent(modelSize);
      if (!allowed) return;
    }

    state.abortController = new AbortController();
    setLoading(true);
    try {
      const response = await fetch("/api/translate-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          language,
          model_size: modelSize,
          dual_subtitles: state.dualSubtitles,
          groq_api_key: state.groqEnabled && state.groqKey ? state.groqKey : null,
        }),
        signal: state.abortController.signal,
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.detail || "Translation failed.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let finalData = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data: ")) continue;
          const evt = JSON.parse(line.slice(6));
          if (evt.type === "progress") {
            updateProgress(evt.percent, evt.stage);
          } else if (evt.type === "error") {
            throw new Error(evt.detail || "Translation failed.");
          } else if (evt.type === "done") {
            updateProgress(100, "Complete!");
            finalData = evt.data;
            if (evt.groq_limits && evt.groq_limits.remaining) {
              const resetStr = evt.groq_limits.reset ? ` • resets in ${evt.groq_limits.reset}` : "";
              groqBtn.textContent = `Groq: On (${evt.groq_limits.remaining})`;
              groqBtn.setAttribute("data-tooltip", `${evt.groq_limits.remaining} requests left${resetStr}`);
            }
          }
        }
      }

      if (!finalData) {
        throw new Error("Translation stream ended unexpectedly.");
      }

      finalData.modelSize = modelSize;
      applyResult(finalData, modelSize);
      addRecentItem(finalData);
      showToast("English subtitles generated successfully.");
    } catch (err) {
      if (err.name !== "AbortError") {
        showToast(err.message || "An unexpected error occurred.", true);
      }
    } finally {
      state.abortController = null;
      setLoading(false);
    }
  });

  function downloadFile(content, extension) {
    if (!content) {
      showToast("No subtitle content available to download.", true);
      return;
    }
    try {
      const safeName = state.title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60) || "subtitles";
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeName}.${extension}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`Downloaded .${extension.toUpperCase()} file.`);
    } catch {
      showToast("Failed to download subtitle file.", true);
    }
  }

  async function copyTranscript() {
    if (!state.segments.length) {
      showToast("No transcript available to copy.", true);
      return;
    }
    try {
      const fullText = state.segments.map((s) => s.text).join("\n");
      await navigator.clipboard.writeText(fullText);
      showToast("English transcript copied to clipboard.");
    } catch {
      showToast("Could not copy to clipboard.", true);
    }
  }

  const positions = ["pos-bottom", "pos-top", "pos-below"];
  const positionLabels = { "pos-bottom": "Pos: Bottom", "pos-top": "Pos: Top", "pos-below": "Pos: Below" };
  let posIndex = 0;

  const styles = ["style-dark", "style-transparent", "style-yellow"];
  const styleLabels = { "style-dark": "Style: Dark", "style-transparent": "Style: Clear", "style-yellow": "Style: Yellow" };
  let styleIndex = 0;

  styleToggleBtn.addEventListener("click", () => {
    playerStage.classList.remove(styles[styleIndex]);
    styleIndex = (styleIndex + 1) % styles.length;
    playerStage.classList.add(styles[styleIndex]);
    styleToggleBtn.textContent = styleLabels[styles[styleIndex]];
  });

  posToggleBtn.addEventListener("click", () => {
    playerStage.classList.remove(positions[posIndex]);
    posIndex = (posIndex + 1) % positions.length;
    playerStage.classList.add(positions[posIndex]);
    posToggleBtn.textContent = positionLabels[positions[posIndex]];
  });

  fullscreenBtn.addEventListener("click", async () => {
    try {
      if (!document.fullscreenElement) {
        await playerStage.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      showToast("Fullscreen is not supported in this browser.", true);
    }
  });

  toggleTranscriptBtn.addEventListener("click", () => {
    const isHidden = workspaceSection.classList.toggle("hidden");
    toggleTranscriptBtn.textContent = isHidden ? "Show Transcript" : "Hide Transcript";
  });

  downloadSrtBtn.addEventListener("click", () => downloadFile(state.srt, "srt"));
  downloadVttBtn.addEventListener("click", () => downloadFile(state.vtt, "vtt"));
  copyTextBtn.addEventListener("click", copyTranscript);

  async function fetchModelStatus() {
    try {
      const res = await fetch("/api/models-status");
      if (res.ok) {
        state.modelStatus = await res.json();
        badgeHardware.textContent = state.modelStatus.device || "CPU";
      }
    } catch {
      badgeHardware.textContent = "CPU";
    }
  }

  // Custom Player Controls
  const customControls = document.getElementById("customControls");
  const videoClickShield = document.getElementById("videoClickShield");
  const cpbPlayBtn = document.getElementById("cpbPlayBtn");
  const cpbPlayIcon = document.getElementById("cpbPlayIcon");
  const cpbPauseIcon = document.getElementById("cpbPauseIcon");
  const cpbBackBtn = document.getElementById("cpbBackBtn");
  const cpbFwdBtn = document.getElementById("cpbFwdBtn");
  const cpbMuteBtn = document.getElementById("cpbMuteBtn");
  const cpbTime = document.getElementById("cpbTime");
  const cpbSeek = document.getElementById("cpbSeek");
  const cpbSpeedBtn = document.getElementById("cpbSpeedBtn");

  function updatePlayIcon(isPlaying) {
    cpbPlayIcon?.classList.toggle("hidden", isPlaying);
    cpbPauseIcon?.classList.toggle("hidden", !isPlaying);
  }

  function isLocalMode() {
    return localVideoPlayer && !localVideoPlayer.classList.contains("hidden");
  }

  function togglePlayPause() {
    if (isLocalMode()) {
      if (localVideoPlayer.paused) {
        localVideoPlayer.play();
        updatePlayIcon(true);
      } else {
        localVideoPlayer.pause();
        updatePlayIcon(false);
      }
      return;
    }
    if (!state.player || typeof state.player.getPlayerState !== "function") return;
    if (state.player.getPlayerState() === 1) state.player.pauseVideo();
    else state.player.playVideo();
  }

  cpbPlayBtn?.addEventListener("click", togglePlayPause);
  videoClickShield?.addEventListener("click", togglePlayPause);
  cpbBackBtn?.addEventListener("click", () => {
    if (isLocalMode()) {
      localVideoPlayer.currentTime = Math.max(0, localVideoPlayer.currentTime - 10);
      return;
    }
    if (state.player?.getCurrentTime) state.player.seekTo(Math.max(0, state.player.getCurrentTime() - 10), true);
  });
  cpbFwdBtn?.addEventListener("click", () => {
    if (isLocalMode()) {
      localVideoPlayer.currentTime = Math.min(localVideoPlayer.duration || 0, localVideoPlayer.currentTime + 10);
      return;
    }
    if (state.player?.getCurrentTime) state.player.seekTo(state.player.getCurrentTime() + 10, true);
  });
  cpbMuteBtn?.addEventListener("click", () => {
    if (isLocalMode()) {
      localVideoPlayer.muted = !localVideoPlayer.muted;
      return;
    }
    if (!state.player?.isMuted) return;
    if (state.player.isMuted()) state.player.unMute();
    else state.player.mute();
  });

  const speedOptions = [1, 1.25, 1.5, 2, 0.5];
  let speedIdx = 0;
  cpbSpeedBtn?.addEventListener("click", () => {
    speedIdx = (speedIdx + 1) % speedOptions.length;
    const rate = speedOptions[speedIdx];
    if (isLocalMode()) {
      localVideoPlayer.playbackRate = rate;
    } else {
      state.player?.setPlaybackRate?.(rate);
    }
    cpbSpeedBtn.textContent = `${rate}x`;
  });

  cpbSeek?.addEventListener("input", () => {
    if (isLocalMode()) {
      const dur = localVideoPlayer.duration || 0;
      if (dur > 0) localVideoPlayer.currentTime = (parseFloat(cpbSeek.value) / 100) * dur;
      return;
    }
    if (!state.player?.getDuration) return;
    const dur = state.player.getDuration();
    if (dur > 0) state.player.seekTo((parseFloat(cpbSeek.value) / 100) * dur, true);
  });

  setInterval(() => {
    if (isLocalMode()) {
      const cur = localVideoPlayer.currentTime || 0;
      const dur = localVideoPlayer.duration || 0;
      if (dur > 0) {
        cpbTime.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
        if (document.activeElement !== cpbSeek) {
          cpbSeek.value = String((cur / dur) * 100);
        }
      }
      return;
    }
    if (!state.player?.getCurrentTime || !state.player?.getDuration) return;
    const cur = state.player.getCurrentTime();
    const dur = state.player.getDuration();
    if (dur > 0) {
      cpbTime.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      if (document.activeElement !== cpbSeek) {
        cpbSeek.value = String((cur / dur) * 100);
      }
    }
  }, 250);

  const moreMenuBtn = document.getElementById("moreMenuBtn");
  const moreMenuDropdown = document.getElementById("moreMenuDropdown");

  moreMenuBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    moreMenuDropdown?.classList.toggle("hidden");
  });
  moreMenuDropdown?.addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => moreMenuDropdown?.classList.add("hidden"));

  // Keyboard Shortcuts (F = Fullscreen, Space = Play/Pause, [ / ] = Sync)
  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (playerStage.classList.contains("hidden")) return;

    if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      fullscreenBtn.click();
    } else if (e.key === " ") {
      e.preventDefault();
      if (state.player && typeof state.player.getPlayerState === "function") {
        const st = state.player.getPlayerState();
        if (st === 1) state.player.pauseVideo();
        else state.player.playVideo();
      }
    } else if (e.key === "[") {
      syncBackBtn.click();
    } else if (e.key === "]") {
      syncFwdBtn.click();
    }
  });

  // Desktop Window Controls (pywebview)
  const winMinBtn = document.getElementById("winMinBtn");
  const winMaxBtn = document.getElementById("winMaxBtn");
  const winCloseBtn = document.getElementById("winCloseBtn");

  winMinBtn?.addEventListener("click", () => window.pywebview?.api?.minimize());
  winMaxBtn?.addEventListener("click", () => window.pywebview?.api?.toggle_maximize());
  winCloseBtn?.addEventListener("click", () => window.pywebview?.api?.close());

  document.getElementById("welcomeMinBtn")?.addEventListener("click", () => window.pywebview?.api?.minimize());
  document.getElementById("welcomeMaxBtn")?.addEventListener("click", () => window.pywebview?.api?.toggle_maximize());
  document.getElementById("welcomeCloseBtn")?.addEventListener("click", () => window.pywebview?.api?.close());

  function applyGlossary(text) {
    let out = text;
    state.glossary.forEach(({ find, replace }) => {
      if (find) {
        out = out.split(find).join(replace);
      }
    });
    return out;
  }

  async function loadGlossary() {
    try {
      const res = await fetch("/api/glossary");
      if (res.ok) {
        state.glossary = await res.json();
        renderGlossary();
        return;
      }
    } catch {
      // Fallback to localStorage
    }
    try {
      const raw = localStorage.getItem("subline_glossary");
      state.glossary = raw ? JSON.parse(raw) : [];
    } catch {
      state.glossary = [];
    }
    renderGlossary();
  }

  function saveGlossary() {
    try {
      localStorage.setItem("subline_glossary", JSON.stringify(state.glossary));
    } catch {
      // Ignore storage errors
    }
    fetch("/api/glossary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.glossary),
    }).catch(() => {});
  }

  function renderGlossary() {
    glossaryList.innerHTML = "";
    state.glossary.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "glossary-row";
      row.innerHTML = `<span></span><button type="button" class="glossary-del-btn">Remove</button>`;
      row.querySelector("span").textContent = `${item.find} → ${item.replace}`;
      row.querySelector("button").addEventListener("click", () => {
        state.glossary.splice(idx, 1);
        saveGlossary();
        renderGlossary();
        renderTranscript(state.segments);
      });
      glossaryList.appendChild(row);
    });
  }

  dualToggleBtn.addEventListener("click", () => {
    state.dualSubtitles = !state.dualSubtitles;
    dualToggleBtn.textContent = state.dualSubtitles ? "Dual: ZH+EN" : "Dual: Off";
    showToast(state.dualSubtitles ? "Dual subtitles enabled (applies on next translate)." : "Dual subtitles off.");
  });

  glossaryBtn.addEventListener("click", () => glossaryModal.classList.remove("hidden"));
  glossaryCloseBtn.addEventListener("click", () => glossaryModal.classList.add("hidden"));
  glossaryAddBtn.addEventListener("click", () => {
    const find = glossaryFind.value.trim();
    const replace = glossaryReplace.value.trim();
    if (!find || !replace) return;
    state.glossary.push({ find, replace });
    saveGlossary();
    renderGlossary();
    renderTranscript(state.segments);
    glossaryFind.value = "";
    glossaryReplace.value = "";
  });

  const groqBtn = document.getElementById("groqBtn");
  const groqModal = document.getElementById("groqModal");
  const groqKeyInput = document.getElementById("groqKeyInput");
  const groqCancelBtn = document.getElementById("groqCancelBtn");
  const groqTurnOffBtn = document.getElementById("groqTurnOffBtn");
  const groqSaveBtn = document.getElementById("groqSaveBtn");

  const modelSelectEl = document.getElementById("modelSelect");

  function updateGroqUI() {
    const isGroq = Boolean(state.groqEnabled && state.groqKey);
    groqBtn.textContent = isGroq ? "Groq: On" : "Groq: Off";
    modelSelectEl.classList.toggle("disabled", isGroq);
  }

  async function loadGroqKey() {
    try {
      const res = await fetch("/api/config");
      if (res.ok) {
        const data = await res.json();
        if (data.groq_key) {
          state.groqKey = data.groq_key;
          state.groqEnabled = data.groq_enabled !== false;
          updateGroqUI();
          return;
        }
      }
    } catch {
      // Fallback to localStorage
    }
    try {
      state.groqKey = localStorage.getItem("subline_groq_key") || "";
      state.groqEnabled = Boolean(state.groqKey);
    } catch {
      state.groqKey = "";
      state.groqEnabled = false;
    }
    updateGroqUI();
  }

  groqBtn.addEventListener("click", () => {
    groqKeyInput.value = state.groqKey;
    groqModal.classList.remove("hidden");
  });
  groqCancelBtn.addEventListener("click", () => groqModal.classList.add("hidden"));
  groqTurnOffBtn.addEventListener("click", () => {
    state.groqEnabled = false;
    fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groq_enabled: false }),
    }).catch(() => {});
    updateGroqUI();
    groqModal.classList.add("hidden");
    showToast("Switched to Local Whisper mode (key kept saved).");
  });
  groqSaveBtn.addEventListener("click", () => {
    state.groqKey = groqKeyInput.value.trim();
    state.groqEnabled = Boolean(state.groqKey);
    try {
      localStorage.setItem("subline_groq_key", state.groqKey);
    } catch {
      // Ignore storage errors
    }
    fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groq_key: state.groqKey, groq_enabled: state.groqEnabled }),
    }).catch(() => {});
    updateGroqUI();
    groqModal.classList.add("hidden");
    showToast(state.groqEnabled ? "Groq Cloud mode enabled (3–5s per video)." : "Switched to Local Whisper mode.");
  });

  // Welcome Screen (first-time guide)
  const welcomeOverlay = document.getElementById("welcomeOverlay");
  const welcomeStartBtn = document.getElementById("welcomeStartBtn");
  const guideTitle = document.getElementById("guideTitle");
  const guideDesc = document.getElementById("guideDesc");
  const guidePros = document.getElementById("guidePros");
  const guideCons = document.getElementById("guideCons");

  const GUIDE_DATA = {
    groq: {
      title: "Groq Cloud (Recommended)",
      desc: "Sends the extracted audio to Groq's free Whisper Large-v3 cloud servers and returns English subtitles in ~3–5 seconds.",
      pros: [
        "Translates a 5-minute video in ~3–5 seconds",
        "Uses Whisper Large-v3 accuracy without heavy PC load",
        "Zero model download (~3 GB saved)",
      ],
      cons: [
        "Requires a free Groq API key (30 sec setup)",
        "Free tier limit: 2 hours of audio per day",
      ],
    },
    large: {
      title: "Local Whisper — Large-v3",
      desc: "Runs the largest Whisper model directly on your PC for maximum accuracy on fast donghua dialogue and fantasy terms.",
      pros: [
        "100% private & unlimited (no API key or daily limit)",
        "Best accuracy for names, idioms, and background music",
        "Fast on NVIDIA GPU (~10–20s per video)",
      ],
      cons: [
        "One-time ~3.0 GB download",
        "Slow if running on CPU without NVIDIA CUDA",
      ],
    },
    medium: {
      title: "Local Whisper — Medium",
      desc: "A balanced local model that gives solid English translation with half the download size of Large-v3.",
      pros: [
        "100% private & unlimited",
        "Good accuracy for everyday Mandarin & donghua",
        "Smaller ~1.5 GB one-time download",
      ],
      cons: [
        "Slightly less accurate on rare cultivation terms",
        "Takes ~1.5–3 min on CPU for a 5-min video",
      ],
    },
    small: {
      title: "Local Whisper — Small",
      desc: "The lightest local Whisper model, designed for quick translations on CPU.",
      pros: [
        "~3–5x faster on CPU (~30–60s per 5-min video)",
        "Smallest ~500 MB one-time download",
        "100% private & unlimited",
      ],
      cons: [
        "Lower translation accuracy on fast or noisy audio",
      ],
    },
  };

  async function initWelcome() {
    let welcomed = false;
    try {
      const res = await fetch("/api/config");
      if (res.ok) {
        const data = await res.json();
        welcomed = Boolean(data.welcomed);
      }
    } catch {
      // Fallback
    }
    if (!welcomed) {
      try {
        welcomed = Boolean(localStorage.getItem("subline_welcomed"));
      } catch {
        welcomed = false;
      }
    }
    if (!welcomed) {
      welcomeOverlay.classList.remove("hidden");
    }

    document.querySelectorAll(".welcome-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".welcome-opt").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const info = GUIDE_DATA[btn.dataset.guide];
        if (!info) return;
        guideTitle.textContent = info.title;
        guideDesc.textContent = info.desc;
        guidePros.innerHTML = info.pros.map((p) => `<li>${p}</li>`).join("");
        guideCons.innerHTML = info.cons.map((c) => `<li>${c}</li>`).join("");
      });
    });

    welcomeStartBtn.addEventListener("click", () => {
      welcomeOverlay.classList.add("hidden");
      try {
        localStorage.setItem("subline_welcomed", "1");
      } catch {
        // Ignore storage errors
      }
      fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ welcomed: true }),
      }).catch(() => {});
    });
  }

  const localFileBtn = document.getElementById("localFileBtn");
  const localFileInput = document.getElementById("localFileInput");
  const localVideoPlayer = document.getElementById("localVideoPlayer");

  localFileBtn.addEventListener("click", () => localFileInput.click());
  localFileInput.addEventListener("change", async () => {
    const file = localFileInput.files?.[0];
    if (!file) return;
    const modelSize = document.getElementById("modelSelect").dataset.value || "medium";
    const language = document.getElementById("languageSelect").dataset.value || "zh";

    const fd = new FormData();
    fd.append("file", file);
    fd.append("model_size", modelSize);
    fd.append("language", language);
    if (state.groqEnabled && state.groqKey) fd.append("groq_api_key", state.groqKey);

    setLoading(true);
    updateProgress(30, `Translating ${file.name}...`);
    try {
      const res = await fetch("/api/translate-file", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "File translation failed.");

      state.segments = data.segments || [];
      state.srt = data.srt || "";
      state.vtt = data.vtt || "";
      state.title = data.title || file.name;
      data.modelSize = modelSize;
      addRecentItem(data);

      localVideoPlayer?.pause();
    localVideoPlayer?.classList.add("hidden");
    document.getElementById("ytPlayer")?.classList.remove("hidden");

    heroEmpty.classList.add("hidden");
      playerStage.classList.remove("hidden");
      liveSubtitleBox.classList.remove("hidden");
      customControls?.classList.remove("hidden");
      heroFooter.classList.remove("hidden");
      state.player?.pauseVideo?.();
      document.getElementById("ytPlayer").classList.add("hidden");
      localVideoPlayer.classList.remove("hidden");
      localVideoPlayer.src = URL.createObjectURL(file);
      localVideoPlayer.play().catch(() => {});
      updatePlayIcon(true);
      videoTitleEl.textContent = state.title;
      segmentCountEl.textContent = `${state.segments.length} subtitle lines`;
      renderTranscript(state.segments);

      if (state.syncTimer) clearInterval(state.syncTimer);
      state.syncTimer = setInterval(() => {
        const t = localVideoPlayer.currentTime + state.syncOffset;
        const active = state.segments.find((s) => t >= s.start && t <= s.end);
        liveSubtitleText.textContent = active ? applyGlossary(active.text) : "...";
      }, 80);

      showToast("Local video translated!");
    } catch (err) {
      showToast(err.message || "Failed to translate file.", true);
    } finally {
      setLoading(false);
    }
  });

  // Settings Dropdown (slide-down below gear icon) & Info Modal
  const settingsBtn = document.getElementById("settingsBtn");
  const settingsDropdown = document.getElementById("settingsDropdown");
  const updateStatusText = document.getElementById("updateStatusText");
  const infoBtn = document.getElementById("infoBtn");
  const infoModal = document.getElementById("infoModal");
  const infoCloseBtn = document.getElementById("infoCloseBtn");
  const reopenWelcomeBtn = document.getElementById("reopenWelcomeBtn");

  settingsBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    settingsDropdown.classList.toggle("hidden");
  });
  settingsDropdown?.addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => settingsDropdown?.classList.add("hidden"));

  infoBtn?.addEventListener("click", () => infoModal.classList.remove("hidden"));
  infoCloseBtn?.addEventListener("click", () => infoModal.classList.add("hidden"));
  reopenWelcomeBtn?.addEventListener("click", () => {
    infoModal.classList.add("hidden");
    welcomeOverlay.classList.remove("hidden");
  });

  // In-app Software Updater (with startup check, consent prompt, & tabular-nums MB progress)
  const checkUpdateBtn = document.getElementById("checkUpdateBtn");
  const updateProgressWrap = document.getElementById("updateProgressWrap");
  const updateProgressFill = document.getElementById("updateProgressFill");
  const updateProgressText = document.getElementById("updateProgressText");
  const updateModal = document.getElementById("updateModal");
  const updateModalTitle = document.getElementById("updateModalTitle");
  const updateModalNotes = document.getElementById("updateModalNotes");
  const updateLaterBtn = document.getElementById("updateLaterBtn");
  const updateNowBtn = document.getElementById("updateNowBtn");
  let pendingUpdateUrl = "";

  async function startUpdateDownload(url) {
    if (!url) return;
    settingsDropdown?.classList.remove("hidden");
    updateStatusText.textContent = "Downloading update...";
    updateProgressWrap.classList.remove("hidden");
    if (checkUpdateBtn) checkUpdateBtn.disabled = true;

    try {
      const dlRes = await fetch(`/api/download-update?url=${encodeURIComponent(url)}`);
      const reader = dlRes.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() || "";
        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data: ")) continue;
          const evt = JSON.parse(line.slice(6));
          if (evt.type === "progress") {
            updateProgressFill.style.width = `${evt.percent}%`;
            updateProgressText.textContent = `${evt.mb_done} MB / ${evt.mb_total} MB (${evt.percent}%)`;
          } else if (evt.type === "done") {
            updateProgressFill.style.width = "100%";
            updateStatusText.textContent = "Installer launched!";
            showToast("Update downloaded — launching installer!");
          } else if (evt.type === "error") {
            throw new Error(evt.detail);
          }
        }
      }
    } catch {
      updateStatusText.textContent = "Update download failed.";
      showToast("Update download failed.", true);
    } finally {
      if (checkUpdateBtn) checkUpdateBtn.disabled = false;
    }
  }

  async function checkForUpdates(silent = false) {
    if (!silent) updateStatusText.textContent = "Checking for updates...";
    try {
      const res = await fetch("/api/check-update");
      if (!res.ok) throw new Error("Update check failed.");
      const data = await res.json();
      if (data.has_update && data.url) {
        pendingUpdateUrl = data.url;
        updateStatusText.textContent = `Update v${data.latest_version} available!`;
        updateModalTitle.textContent = `Subline v${data.latest_version} Available`;
        updateModalNotes.textContent = data.notes || "A new version of Subline is ready to download and install.";
        updateModal.classList.remove("hidden");
      } else if (!silent) {
        updateStatusText.textContent = `You're on the latest version (v${data.current_version}).`;
        showToast(`You're on the latest version (v${data.current_version}).`);
      }
    } catch {
      if (!silent) {
        updateStatusText.textContent = "Could not check for updates.";
        showToast("Could not check for updates.", true);
      }
    }
  }

  updateLaterBtn?.addEventListener("click", () => updateModal.classList.add("hidden"));
  updateNowBtn?.addEventListener("click", () => {
    updateModal.classList.add("hidden");
    startUpdateDownload(pendingUpdateUrl);
  });
  checkUpdateBtn?.addEventListener("click", () => checkForUpdates(false));
  setTimeout(() => checkForUpdates(true), 2500);

  // Sync hero overlay text with 28s background video loop
  const heroBgVideo = document.getElementById("heroBgVideo");
  const heroEmptyTitle = document.getElementById("heroEmptyTitle");
  const heroEmptySub = document.getElementById("heroEmptySub");
  const heroEmptyContent = document.querySelector(".hero-empty-content");
  const HERO_SLIDES = [
    { start: 0, title: "YouTube & Video Subtitles", sub: "Paste any foreign YouTube URL above or open a Local Video." },
    { start: 4, title: "99+ Languages → English", sub: "Built for Chinese donghua, anime, K-dramas, Spanish, and more." },
    { start: 8, title: "3–5 Second Fast Mode", sub: "Turn on Groq Cloud for near-instant translations." },
    { start: 12, title: "Offline & Unlimited", sub: "Run Whisper locally on your GPU or CPU with no daily limits." },
    { start: 16, title: "Cinema Fullscreen", sub: "Watch with live English or Dual ZH+EN subtitles right on the video." },
    { start: 20, title: "Donghua Glossary", sub: "Save custom character names so they stay consistent every episode." },
    { start: 24, title: "One-Click Export", sub: "Download .SRT or .VTT files, or copy the full English script." },
  ];
  let lastHeroSlide = 0;
  let playingSecondClip = false;

  heroBgVideo?.addEventListener("timeupdate", () => {
    if (playingSecondClip) return;
    const t = heroBgVideo.currentTime || 0;
    let idx = 0;
    for (let i = HERO_SLIDES.length - 1; i >= 0; i--) {
      if (t >= HERO_SLIDES[i].start) {
        idx = i;
        break;
      }
    }
    if (idx !== lastHeroSlide && heroEmptyContent) {
      lastHeroSlide = idx;
      heroEmptyContent.style.opacity = "0";
      heroEmptyContent.style.transform = "translateY(6px)";
      setTimeout(() => {
        if (heroEmptyTitle) heroEmptyTitle.textContent = HERO_SLIDES[idx].title;
        if (heroEmptySub) heroEmptySub.textContent = HERO_SLIDES[idx].sub;
        heroEmptyContent.style.opacity = "1";
        heroEmptyContent.style.transform = "translateY(0)";
      }, 450);
    }
  });

  const heroLogoOverlay = document.getElementById("heroLogoOverlay");
  const heroLogoText = document.getElementById("heroLogoText");
  let typeTimer = null;

  function startLogoTypewriter() {
    if (typeTimer) clearInterval(typeTimer);
    const word = "subline";
    let pos = 0;
    let deleting = false;
    let pauseTicks = 0;
    if (heroLogoText) heroLogoText.textContent = "";

    typeTimer = setInterval(() => {
      if (!playingSecondClip) return;
      if (pauseTicks > 0) {
        pauseTicks--;
        return;
      }
      if (!deleting) {
        pos++;
        if (heroLogoText) heroLogoText.textContent = word.slice(0, pos);
        if (pos >= word.length) {
          deleting = true;
          pauseTicks = 8;
        }
      } else {
        pos--;
        if (heroLogoText) heroLogoText.textContent = word.slice(0, pos);
        if (pos <= 0) {
          deleting = false;
          pauseTicks = 3;
        }
      }
    }, 130);
  }

  heroBgVideo?.addEventListener("ended", () => {
    playingSecondClip = !playingSecondClip;
    if (playingSecondClip) {
      if (heroEmptyContent) heroEmptyContent.style.opacity = "0";
      heroLogoOverlay?.classList.remove("hidden");
      startLogoTypewriter();
      heroBgVideo.src = "/static/hero-bg-2.mp4";
      heroBgVideo.play().catch(() => {});
    } else {
      if (typeTimer) {
        clearInterval(typeTimer);
        typeTimer = null;
      }
      heroLogoOverlay?.classList.add("hidden");
      lastHeroSlide = 0;
      if (heroEmptyTitle) heroEmptyTitle.textContent = HERO_SLIDES[0].title;
      if (heroEmptySub) heroEmptySub.textContent = HERO_SLIDES[0].sub;
      if (heroEmptyContent) {
        heroEmptyContent.style.opacity = "1";
        heroEmptyContent.style.transform = "translateY(0)";
      }
      heroBgVideo.src = "/static/hero-bg.mp4";
      heroBgVideo.play().catch(() => {});
    }
  });

  // Initialize
  initTheme();
  initCustomSelects();
  initWelcome();
  loadRecentFromStorage();
  loadGlossary();
  loadGroqKey();
  fetchModelStatus();
})();
