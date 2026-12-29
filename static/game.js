/* ============================================================================
 * game.js — 60fps Retro CRT Pac-Man Renderer, Player Gate, Stages & Leaderboard
 *
 * Engine Routing:
 *   - Local Windows (`python server.py`): 100% of game logic runs inside
 *     32-bit MASM pacman_engine.dll (/api/step, /api/level, /api/leaderboard).
 *   - Vercel Cloud: Gameplay runs via the 1-to-1 CloudMirrorEngine at 60fps
 *     while the Global Leaderboard persists to Upstash Redis via /api/leaderboard!
 * ============================================================================ */

(() => {
  const GRID_ROWS = 20;
  const GRID_COLS = 20;
  const TILE_WALL = 0x01;
  const TILE_PELLET = 0x02;
  const TILE_POWER = 0x04;
  const TILE_FRUIT = 0x08;
  const TILE_HOUSE = 0x10;

  const STATUS_PLAYING = 0;
  const STATUS_LEVEL_CLEAR = 1;
  const STATUS_GAMEOVER = 2;
  const STATUS_VICTORY = 3;

  const STAGE_META = {
    1: { key: "easy", label: "EASY", speedMs: 165, cls: "stage-easy" },
    2: { key: "normal", label: "NORMAL", speedMs: 132, cls: "stage-normal" },
    3: { key: "hard", label: "HARD", speedMs: 108, cls: "stage-hard" },
  };

  const GHOST_COLORS = ["#ff2e4c", "#ff8fd4", "#2ee8ff", "#ff9f2e"];
  const PLAYER_NAME_KEY = "pacman_player_name_v1";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const TILE_PX = canvas.width / GRID_COLS; // 40px per tile at 800x800 HD
  const SCALE = TILE_PX / 30;               // Proportional sprite scale factor

  // HUD & Overlays
  const hudScore = document.getElementById("hudScore");
  const hudLevel = document.getElementById("hudLevel");
  const hudPellets = document.getElementById("hudPellets");
  const hudPowerBar = document.getElementById("hudPowerBar");
  const hudLives = document.getElementById("hudLives");
  const crtBezel = document.getElementById("crtBezel");
  const crtHousing = document.getElementById("crtHousing");
  const btnFullscreen = document.getElementById("btnFullscreen");
  const btnFsDeck = document.getElementById("btnFsDeck");

  const overlay = document.getElementById("overlay");
  const overlayStart = document.getElementById("overlayStart");
  const overlayLevelClear = document.getElementById("overlayLevelClear");
  const overlayEnd = document.getElementById("overlayEnd");
  const startForm = document.getElementById("startForm");
  const startNameInput = document.getElementById("startNameInput");
  const nameError = document.getElementById("nameError");

  const levelClearTitle = document.getElementById("levelClearTitle");
  const levelClearSub = document.getElementById("levelClearSub");
  const endKicker = document.getElementById("endKicker");
  const endTitle = document.getElementById("endTitle");
  const endPlayerName = document.getElementById("endPlayerName");
  const finalScoreVal = document.getElementById("finalScoreVal");
  const autoSaveBanner = document.getElementById("autoSaveBanner");

  // Sidebar: Player & Leaderboard
  const activePlayerDisplay = document.getElementById("activePlayerDisplay");
  const dbStatusBadge = document.getElementById("dbStatusBadge");
  const leaderboardList = document.getElementById("leaderboardList");

  // Hidden Viva Inspector (F9)
  const vivaInspector = document.getElementById("vivaInspector");
  const telLatency = document.getElementById("telLatency");
  const telAction = document.getElementById("telAction");
  const telEax = document.getElementById("telEax");
  const telCoord = document.getElementById("telCoord");
  const telOffset = document.getElementById("telOffset");
  const telTileHex = document.getElementById("telTileHex");
  const telBridge = document.getElementById("telBridge");
  const bitChips = [0, 1, 2, 3, 4].map((i) => document.getElementById(`bit${i}`));

  // ==================== WEBAUDIO RETRO ARCADE SYNTH ====================
  class ArcadeAudio {
    constructor() {
      this.enabled = true;
      this.ctx = null;
      this.wakaFlip = false;
    }
    ensure() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
      return this.ctx;
    }
    tone(freqStart, freqEnd, duration, type = "triangle", gainPeak = 0.09, delay = 0) {
      const ac = this.ensure();
      if (!ac) return;
      const now = ac.currentTime + delay;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }
    waka() {
      this.wakaFlip = !this.wakaFlip;
      this.tone(this.wakaFlip ? 310 : 240, this.wakaFlip ? 490 : 190, 0.075, "triangle", 0.07);
    }
    power() {
      this.tone(240, 820, 0.22, "sawtooth", 0.09);
      this.tone(420, 960, 0.2, "square", 0.05, 0.08);
    }
    fruit() {
      this.tone(523, 659, 0.08, "square", 0.08, 0);
      this.tone(659, 784, 0.1, "square", 0.08, 0.08);
      this.tone(784, 1046, 0.14, "square", 0.08, 0.16);
    }
    eatGhost() {
      this.tone(360, 1200, 0.18, "sawtooth", 0.11);
      this.tone(600, 1500, 0.14, "square", 0.08, 0.09);
    }
    loseLife() {
      [440, 392, 349, 311, 261, 196].forEach((n, i) => this.tone(n, n * 0.88, 0.11, "sawtooth", 0.09, i * 0.09));
    }
    levelClear() {
      [523, 659, 784, 1046, 784, 1046].forEach((n, i) => this.tone(n, n * 1.02, 0.11, "square", 0.08, i * 0.09));
    }
    startJingle() {
      [261, 523, 392, 329, 523, 392, 329].forEach((n, i) => this.tone(n, n, 0.09, "square", 0.07, i * 0.085));
    }
  }
  const sfx = new ArcadeAudio();

  // ==================== CLIENT STATE ====================
  let useCloudMirror = false;
  let state = null;
  let prevState = null;
  let lastStepAt = performance.now();
  let stepIntervalMs = 165;
  let maxPowerForLevel = 42;
  let running = false;
  let paused = false;
  let stepInFlight = false;
  let desiredDir = 3;
  let currentDir = 3;

  let playerName = "";
  let selectedStartLevel = 1;
  let activeLbFilter = "all";

  const particles = [];
  const popups = [];

  function spawnParticles(col, row, color, count = 10) {
    const cx = (col + 0.5) * TILE_PX;
    const cy = (row + 0.5) * TILE_PX;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const speed = 1.2 + Math.random() * 2.8;
      particles.push({
        x: cx, y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1.0,
        color,
        size: 2 + Math.random() * 2.5,
      });
    }
  }

  function spawnPopup(col, row, text, color = "#ffd426") {
    popups.push({
      x: (col + 0.5) * TILE_PX,
      y: (row + 0.35) * TILE_PX,
      text, color, life: 1.0,
    });
  }

  // ==================== ENGINE & UPSTASH LEADERBOARD API ====================
  async function detectBackendMode() {
    const host = window.location.hostname;
    const isLocalHost = host === "127.0.0.1" || host === "localhost";
    if (!isLocalHost && window.CloudMirrorEngine) {
      useCloudMirror = true;
      return;
    }
    try {
      const res = await fetch("/api/state", { headers: { Accept: "application/json" } });
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("application/json")) {
        useCloudMirror = false;
        return;
      }
    } catch (_) {
      /* fall back to cloud gameplay mirror */
    }
    useCloudMirror = Boolean(window.CloudMirrorEngine);
  }

  async function engineCall(url, options = {}) {
    if (useCloudMirror && window.CloudMirrorEngine) {
      const body = options.body ? JSON.parse(options.body) : {};
      if (url === "/api/state") return window.CloudMirrorEngine.getState();
      if (url === "/api/level") return window.CloudMirrorEngine.loadLevel(Number(body.level || 1));
      if (url === "/api/step") return window.CloudMirrorEngine.step(body);
    }
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    return res.json();
  }

  // Leaderboard ALWAYS prefers /api/leaderboard (Upstash Redis on Vercel, MASM32 scores.dat locally)
  async function fetchLeaderboard(stageFilter = activeLbFilter) {
    activeLbFilter = stageFilter;
    try {
      const res = await fetch(`/api/leaderboard?stage=${encodeURIComponent(stageFilter)}`, {
        headers: { Accept: "application/json" },
      });
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("application/json")) {
        const data = await res.json();
        if (data.ok && data.configured) {
          setDbBadge(data.source);
          renderLeaderboard(data.scores || []);
          return;
        }
      }
    } catch (_) {
      /* fallback below */
    }

    if (window.CloudMirrorEngine) {
      const local = window.CloudMirrorEngine.getScores(stageFilter);
      setDbBadge("local-browser");
      renderLeaderboard(local.scores || []);
    }
  }

  async function autoSaveScore(name, scoreVal, levelNum) {
    if (!scoreVal || scoreVal <= 0) {
      autoSaveBanner.textContent = "SCORE 0 — EAT PELLETS TO JOIN THE LEADERBOARD!";
      return;
    }

    const stageKey = (STAGE_META[levelNum] || STAGE_META[1]).key;
    autoSaveBanner.textContent = "Saving score to leaderboard...";

    try {
      const res = await fetch("/api/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, score: scoreVal, stage: stageKey }),
      });
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("application/json")) {
        const data = await res.json();
        if (data.ok && data.configured) {
          setDbBadge(data.source);
          const rankTxt = data.rank ? ` · RANK #${data.rank}` : "";
          const bestTxt = data.isNewBest ? " (NEW BEST!)" : "";
          autoSaveBanner.textContent = `SCORE SAVED${rankTxt}${bestTxt}`;
          await fetchLeaderboard(activeLbFilter);
          return;
        }
      }
    } catch (_) {
      /* fallback below */
    }

    if (window.CloudMirrorEngine) {
      const local = window.CloudMirrorEngine.saveScore(name, scoreVal, stageKey);
      setDbBadge("local-browser");
      const rankTxt = local.rank ? ` · RANK #${local.rank}` : "";
      const bestTxt = local.isNewBest ? " (NEW BEST!)" : "";
      autoSaveBanner.textContent = `SCORE SAVED${rankTxt}${bestTxt}`;
      await fetchLeaderboard(activeLbFilter);
    }
  }

  function setDbBadge(source) {
    if (source === "upstash-redis") {
      dbStatusBadge.textContent = "UPSTASH LIVE";
      dbStatusBadge.classList.add("live-db");
    } else if (source === "masm32-win32-file") {
      dbStatusBadge.textContent = "LIVE RANK";
      dbStatusBadge.classList.add("live-db");
    } else {
      dbStatusBadge.textContent = "LOCAL RANK";
      dbStatusBadge.classList.remove("live-db");
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function renderLeaderboard(scores) {
    if (!scores.length) {
      leaderboardList.innerHTML = `<li class="lb-empty">No scores on this stage yet — be #1!</li>`;
      return;
    }
    const meKey = playerName.toLowerCase();
    leaderboardList.innerHTML = scores
      .map((entry, idx) => {
        const rank = entry.rank || idx + 1;
        const stage = (entry.stage || "easy").toLowerCase();
        const topCls = rank === 1 ? "rank-1" : rank === 2 ? "rank-2" : rank === 3 ? "rank-3" : "";
        const meCls = meKey && entry.name.toLowerCase() === meKey ? "is-me" : "";
        return `
          <li class="${topCls} ${meCls}">
            <span class="lb-rank">#${rank}</span>
            <span class="lb-name">${escapeHtml(entry.name)}</span>
            <span class="lb-stage ${stage}">${stage.toUpperCase()}</span>
            <span class="lb-score">${String(entry.score).padStart(6, "0")}</span>
          </li>`;
      })
      .join("");
  }

  // ==================== PLAYER NAME & STAGE MANAGEMENT ====================
  function setPlayerName(raw) {
    const clean = String(raw || "").replace(/[^A-Za-z0-9 _\-]/g, "").trim().slice(0, 16);
    if (!clean) return false;
    playerName = clean;
    activePlayerDisplay.textContent = clean.toUpperCase();
    startNameInput.value = clean;
    try { localStorage.setItem(PLAYER_NAME_KEY, clean); } catch (_) {}
    return true;
  }

  function syncStageSelection(lvl) {
    selectedStartLevel = lvl;
    const meta = STAGE_META[lvl] || STAGE_META[1];
    stepIntervalMs = meta.speedMs;
    maxPowerForLevel = 50 - lvl * 8;

    document.querySelectorAll("#startStagePicker .stage-card").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.level) === lvl);
    });
    document.querySelectorAll(".lvl-pill").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.level) === lvl);
    });
  }

  async function loadLevel(levelNum, autoStart = false) {
    const data = await engineCall("/api/level", {
      method: "POST",
      body: JSON.stringify({ level: levelNum }),
    });
    prevState = data;
    state = data;
    desiredDir = 3;
    currentDir = 3;
    lastStepAt = performance.now();
    syncStageSelection(data.level);
    updateHudAndTelemetry(data);

    if (autoStart) {
      hideAllOverlays();
      running = true;
      paused = false;
      document.getElementById("btnPause").textContent = "PAUSE";
      document.getElementById("btnPause").classList.remove("active");
      sfx.startJingle();
    }
  }

  // ==================== OVERLAYS ====================
  function hideAllOverlays() {
    startNameInput.blur();
    overlay.classList.add("hidden");
    overlayStart.classList.add("hidden");
    overlayLevelClear.classList.add("hidden");
    overlayEnd.classList.add("hidden");
  }

  function showStartOverlay(clearName = false) {
    running = false;
    paused = false;
    document.getElementById("btnPause").textContent = "PAUSE";
    document.getElementById("btnPause").classList.remove("active");
    if (clearName) {
      playerName = "";
      startNameInput.value = "";
      activePlayerDisplay.textContent = "GUEST";
      try { localStorage.removeItem(PLAYER_NAME_KEY); } catch (_) {}
    }
    overlay.classList.remove("hidden");
    overlayStart.classList.remove("hidden");
    overlayLevelClear.classList.add("hidden");
    overlayEnd.classList.add("hidden");
    nameError.textContent = "";
    startNameInput.classList.remove("input-shake");
    setTimeout(() => startNameInput.focus(), 50);
  }

  async function fullReset() {
    running = false;
    paused = false;
    await loadLevel(selectedStartLevel, false);
    showStartOverlay(true);
  }

  function showLevelClear(lvl) {
    running = false;
    const curMeta = STAGE_META[lvl] || STAGE_META[1];
    const nextMeta = STAGE_META[lvl + 1] || STAGE_META[3];
    const bonus = lvl === 1 ? 300 : lvl === 2 ? 600 : 1000;
    overlay.classList.remove("hidden");
    overlayStart.classList.add("hidden");
    overlayEnd.classList.add("hidden");
    overlayLevelClear.classList.remove("hidden");
    levelClearTitle.textContent = `${curMeta.label} STAGE CLEARED!`;
    levelClearSub.textContent = `+${bonus} STAGE BONUS! Total: ${state.score} · Next: ${nextMeta.label}`;
    sfx.levelClear();
  }

  function showEndScreen(isVictory) {
    running = false;
    overlay.classList.remove("hidden");
    overlayStart.classList.add("hidden");
    overlayLevelClear.classList.add("hidden");
    overlayEnd.classList.remove("hidden");

    endKicker.textContent = isVictory ? "ALL 3 STAGES CONQUERED" : "GAME OVER";
    endKicker.className = `overlay-kicker ${isVictory ? "green" : "red"}`;
    endTitle.textContent = isVictory ? "ARCADE CHAMPION!" : "GOOD RUN!";
    endPlayerName.textContent = (playerName || "PLAYER").toUpperCase();
    finalScoreVal.textContent = String(state.score).padStart(6, "0");
    if (isVictory) sfx.levelClear();

    // Automatically save score to Upstash Redis / Leaderboard!
    autoSaveScore(playerName || "PLAYER", state.score, state.level);
  }

  // ==================== HUD & HIDDEN INSPECTOR ====================
  function updateHudAndTelemetry(d) {
    const meta = STAGE_META[d.level] || STAGE_META[1];
    hudScore.textContent = String(d.score).padStart(6, "0");
    hudLevel.textContent = meta.label;
    hudLevel.className = `hud-value ${meta.cls}`;
    hudPellets.textContent = String(d.pelletsLeft);

    const pct = Math.max(0, Math.min(100, (d.powerTimer / maxPowerForLevel) * 100));
    hudPowerBar.style.width = `${pct}%`;

    hudLives.innerHTML = "";
    for (let i = 0; i < Math.max(0, d.lives); i++) {
      const icon = document.createElement("span");
      icon.className = "life-icon";
      hudLives.appendChild(icon);
    }

    // Update hidden viva inspector (only visible if user presses F9)
    telLatency.textContent = `${d.elapsedUs ?? 0} µs`;
    telAction.textContent = d.action || "MovePacman";
    telEax.textContent = `${((d.eax >>> 0).toString(16).toUpperCase().padStart(8, "0"))}h`;
    telCoord.textContent = `(${d.pacRow}, ${d.pacCol})`;
    telOffset.textContent = `+${d.pacRow * GRID_COLS + d.pacCol}`;
    telBridge.textContent = d.bridgeMode || "Active";

    const tb = d.lastTileByte & 0xff;
    const bin = tb.toString(2).padStart(8, "0");
    telTileHex.textContent = `${tb.toString(16).toUpperCase().padStart(2, "0")}h · ${bin.slice(0, 4)}_${bin.slice(4)}b`;
    bitChips.forEach((chip, bitIdx) => {
      const isSet = (tb & (1 << bitIdx)) !== 0;
      chip.classList.remove("lit", "lit-warn");
      if (isSet) chip.classList.add(bitIdx === 0 || bitIdx === 4 ? "lit-warn" : "lit");
    });
  }

  // ==================== MAIN DISCRETE ENGINE STEP ====================
  function queueDirection(newDir) {
    desiredDir = newDir;
    // If Pac-Man is currently stopped against a wall, respond immediately without waiting a full tick!
    if (
      running &&
      !paused &&
      !stepInFlight &&
      state &&
      state.gameStatus === STATUS_PLAYING &&
      prevState &&
      prevState.pacRow === state.pacRow &&
      prevState.pacCol === state.pacCol &&
      performance.now() - lastStepAt > 45
    ) {
      performEngineStep();
    }
  }

  async function performEngineStep() {
    if (!running || paused || stepInFlight || !state) return;
    if (state.gameStatus !== STATUS_PLAYING) return;

    stepInFlight = true;
    try {
      const prev = state;
      const res = await engineCall("/api/step", {
        method: "POST",
        body: JSON.stringify({
          dir: desiredDir,
          fallbackDir: currentDir,
          moveGhost: true,
        }),
      });

      // Keep currentDir synced to the real direction Pac-Man moved in Assembly
      if (res.moveEax === 7 || res.ghostEax === 1) {
        // On life loss / respawn, reset both queued & active direction cleanly so Pac-Man never slams a wall
        currentDir = res.pacDir;
        desiredDir = res.pacDir;
        prevState = res;
      } else {
        if (res.moveEax !== 0) {
          currentDir = res.pacDir;
        }
        prevState = prev;
      }

      state = res;
      lastStepAt = performance.now();
      updateHudAndTelemetry(res);

      if (res.moveEax === 2) {
        sfx.waka();
        spawnParticles(res.pacCol, res.pacRow, "#ffe8a3", 5);
      } else if (res.moveEax === 3) {
        sfx.power();
        spawnParticles(res.pacCol, res.pacRow, "#38e2ff", 14);
        spawnPopup(res.pacCol, res.pacRow, "+50 POWER!", "#38e2ff");
      } else if (res.moveEax === 4) {
        sfx.fruit();
        spawnParticles(res.pacCol, res.pacRow, "#ff3b5c", 14);
        spawnPopup(res.pacCol, res.pacRow, "+100", "#ff8fd4");
      }

      if (res.moveEax === 6 || res.ghostEax === 2) {
        sfx.eatGhost();
        const gained = Math.max(200, res.score - prev.score);
        spawnParticles(res.pacCol, res.pacRow, "#38e2ff", 18);
        spawnPopup(res.pacCol, res.pacRow, `+${gained}!`, "#46f08c");
      } else if (res.moveEax === 7 || res.ghostEax === 1) {
        sfx.loseLife();
        spawnParticles(prev.pacCol, prev.pacRow, "#ffd426", 18);
      }

      if (res.gameStatus === STATUS_LEVEL_CLEAR) {
        showLevelClear(res.level);
      } else if (res.gameStatus === STATUS_GAMEOVER) {
        showEndScreen(false);
      } else if (res.gameStatus === STATUS_VICTORY) {
        showEndScreen(true);
      }
    } finally {
      stepInFlight = false;
    }
  }

  // ==================== 60FPS RETRO ARCADE CANVAS RENDERER ====================
  function isWallAt(grid, r, c) {
    if (r < 0 || r >= GRID_ROWS || c < 0 || c >= GRID_COLS) return false;
    return (grid[r * GRID_COLS + c] & TILE_WALL) !== 0;
  }

  function drawRoundedWallCell(grid, r, c) {
    const x = c * TILE_PX;
    const y = r * TILE_PX;
    const pad = Math.round(4 * SCALE);
    const top = isWallAt(grid, r - 1, c);
    const bot = isWallAt(grid, r + 1, c);
    const lft = isWallAt(grid, r, c - 1);
    const rgt = isWallAt(grid, r, c + 1);

    ctx.fillStyle = "#0b1942";
    ctx.fillRect(
      x + (lft ? 0 : pad),
      y + (top ? 0 : pad),
      TILE_PX - (lft ? 0 : pad) - (rgt ? 0 : pad),
      TILE_PX - (top ? 0 : pad) - (bot ? 0 : pad)
    );

    ctx.strokeStyle = "#2b73ff";
    ctx.lineWidth = 2.4 * SCALE;
    ctx.shadowColor = "rgba(43, 115, 255, 0.55)";
    ctx.shadowBlur = 6 * SCALE;
    ctx.beginPath();
    if (!top) { ctx.moveTo(x + (lft ? 0 : pad), y + pad); ctx.lineTo(x + TILE_PX - (rgt ? 0 : pad), y + pad); }
    if (!bot) { ctx.moveTo(x + (lft ? 0 : pad), y + TILE_PX - pad); ctx.lineTo(x + TILE_PX - (rgt ? 0 : pad), y + TILE_PX - pad); }
    if (!lft) { ctx.moveTo(x + pad, y + (top ? 0 : pad)); ctx.lineTo(x + pad, y + TILE_PX - (bot ? 0 : pad)); }
    if (!rgt) { ctx.moveTo(x + TILE_PX - pad, y + (top ? 0 : pad)); ctx.lineTo(x + TILE_PX - pad, y + TILE_PX - (bot ? 0 : pad)); }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function drawCherry(cx, cy, t) {
    const bob = Math.sin(t * 0.005) * 1.5 * SCALE;
    ctx.strokeStyle = "#46f08c";
    ctx.lineWidth = 2 * SCALE;
    ctx.beginPath();
    ctx.moveTo(cx - 4 * SCALE, cy + 2 * SCALE + bob);
    ctx.quadraticCurveTo(cx - 1 * SCALE, cy - 7 * SCALE + bob, cx + 4 * SCALE, cy - 8 * SCALE + bob);
    ctx.moveTo(cx + 4 * SCALE, cy + 3 * SCALE + bob);
    ctx.quadraticCurveTo(cx + 3 * SCALE, cy - 5 * SCALE + bob, cx + 4 * SCALE, cy - 8 * SCALE + bob);
    ctx.stroke();

    [[cx - 4.5 * SCALE, cy + 3.5 * SCALE + bob], [cx + 4 * SCALE, cy + 4.5 * SCALE + bob]].forEach(([bx, by]) => {
      ctx.fillStyle = "#ff2e4c";
      ctx.beginPath();
      ctx.arc(bx, by, 4.6 * SCALE, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffd6de";
      ctx.beginPath();
      ctx.arc(bx - 1.5 * SCALE, by - 1.5 * SCALE, 1.3 * SCALE, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawPacman(px, py, dir, t) {
    const angleByDir = [-Math.PI / 2, Math.PI / 2, Math.PI, 0];
    const baseAngle = angleByDir[dir] ?? 0;
    const chomp = running && !paused ? 0.08 + Math.abs(Math.sin(t * 0.02)) * 0.28 : 0.22;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(baseAngle);
    ctx.fillStyle = "#ffd426";
    ctx.shadowColor = "rgba(255, 212, 38, 0.55)";
    ctx.shadowBlur = 10 * SCALE;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, TILE_PX * 0.43, chomp * Math.PI, (2 - chomp) * Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = "#161105";
    ctx.beginPath();
    ctx.arc(2 * SCALE, -TILE_PX * 0.2, 1.9 * SCALE, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawGhost(gx, gy, ghost, powerTimer, t) {
    const r = TILE_PX * 0.41;
    const frightened = ghost.state === 1;
    const flashing = frightened && powerTimer > 0 && powerTimer <= 10 && Math.floor(t / 140) % 2 === 0;
    const bodyColor = frightened ? (flashing ? "#f4f6ff" : "#2448ff") : GHOST_COLORS[ghost.id % 4];
    const wave = Math.sin(t * 0.015 + ghost.id) * 1.4 * SCALE;

    ctx.save();
    ctx.translate(gx, gy);
    ctx.fillStyle = bodyColor;
    ctx.shadowColor = bodyColor;
    ctx.shadowBlur = (frightened ? 10 : 7) * SCALE;

    ctx.beginPath();
    ctx.arc(0, -2 * SCALE, r, Math.PI, 0, false);
    ctx.lineTo(r, r - 1 * SCALE);
    ctx.lineTo(r * 0.5, r - 4 * SCALE + wave);
    ctx.lineTo(0, r - 1 * SCALE);
    ctx.lineTo(-r * 0.5, r - 4 * SCALE - wave);
    ctx.lineTo(-r, r - 1 * SCALE);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    if (frightened) {
      ctx.fillStyle = flashing ? "#ff2e4c" : "#ffe8a3";
      ctx.fillRect(-5 * SCALE, -5 * SCALE, 3 * SCALE, 3 * SCALE);
      ctx.fillRect(2 * SCALE, -5 * SCALE, 3 * SCALE, 3 * SCALE);
      ctx.strokeStyle = flashing ? "#ff2e4c" : "#ffe8a3";
      ctx.lineWidth = 1.6 * SCALE;
      ctx.beginPath();
      ctx.moveTo(-6 * SCALE, 3 * SCALE);
      ctx.lineTo(-3 * SCALE, 1 * SCALE);
      ctx.lineTo(0, 3 * SCALE);
      ctx.lineTo(3 * SCALE, 1 * SCALE);
      ctx.lineTo(6 * SCALE, 3 * SCALE);
      ctx.stroke();
    } else {
      const dx = (ghost.dir === 2 ? -1.8 : ghost.dir === 3 ? 1.8 : 0) * SCALE;
      const dy = (ghost.dir === 0 ? -1.8 : ghost.dir === 1 ? 1.8 : 0) * SCALE;
      [-4.2 * SCALE, 4.2 * SCALE].forEach((ex) => {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.ellipse(ex, -3 * SCALE, 3.2 * SCALE, 4 * SCALE, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#0b1a4d";
        ctx.beginPath();
        ctx.arc(ex + dx, -3 * SCALE + dy, 1.7 * SCALE, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  function interpCoord(prevVal, currVal, alpha) {
    if (Math.abs(currVal - prevVal) > 1) return currVal;
    return prevVal + (currVal - prevVal) * alpha;
  }

  function renderFrame(now) {
    requestAnimationFrame(renderFrame);

    if (running && !paused && now - lastStepAt >= stepIntervalMs) {
      performEngineStep();
    }

    ctx.fillStyle = "#05070e";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!state || !state.grid) return;

    const grid = state.grid;
    const alpha = running && !paused ? Math.min(1, (now - lastStepAt) / stepIntervalMs) : 1;

    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const tile = grid[r * GRID_COLS + c];
        const cx = (c + 0.5) * TILE_PX;
        const cy = (r + 0.5) * TILE_PX;

        if (tile & TILE_WALL) {
          drawRoundedWallCell(grid, r, c);
        } else if (tile & TILE_HOUSE) {
          ctx.fillStyle = "rgba(255, 143, 212, 0.08)";
          ctx.fillRect(c * TILE_PX, r * TILE_PX, TILE_PX, TILE_PX);
          if (r === 8) {
            ctx.fillStyle = "#ff8fd4";
            ctx.fillRect(c * TILE_PX + 2, r * TILE_PX, TILE_PX - 4, 3);
          }
        }

        if (tile & TILE_PELLET) {
          ctx.fillStyle = "#ffe8a3";
          ctx.beginPath();
          ctx.arc(cx, cy, 2.7 * SCALE, 0, Math.PI * 2);
          ctx.fill();
        } else if (tile & TILE_POWER) {
          const pulse = (5.2 + Math.sin(now * 0.01) * 1.6) * SCALE;
          ctx.fillStyle = "#ffd426";
          ctx.shadowColor = "#ffb830";
          ctx.shadowBlur = 12 * SCALE;
          ctx.beginPath();
          ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        } else if (tile & TILE_FRUIT) {
          drawCherry(cx, cy, now);
        }
      }
    }

    ctx.fillStyle = "rgba(56, 226, 255, 0.35)";
    ctx.font = "bold 10px monospace";
    ctx.fillText("◄", 3, 9.5 * TILE_PX + 3);
    ctx.fillText("►", canvas.width - 11, 9.5 * TILE_PX + 3);

    const pRow = prevState ? interpCoord(prevState.pacRow, state.pacRow, alpha) : state.pacRow;
    const pCol = prevState ? interpCoord(prevState.pacCol, state.pacCol, alpha) : state.pacCol;
    drawPacman((pCol + 0.5) * TILE_PX, (pRow + 0.5) * TILE_PX, state.pacDir, now);

    state.ghosts.forEach((g, idx) => {
      const pg = prevState && prevState.ghosts ? prevState.ghosts[idx] : g;
      const gRow = interpCoord(pg.row, g.row, alpha);
      const gCol = interpCoord(pg.col, g.col, alpha);
      drawGhost((gCol + 0.5) * TILE_PX, (gRow + 0.5) * TILE_PX, g, state.powerTimer, now);
    });

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx; p.y += p.vy; p.life -= 0.045;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    for (let i = popups.length - 1; i >= 0; i--) {
      const pop = popups[i];
      pop.y -= 0.7; pop.life -= 0.025;
      if (pop.life <= 0) { popups.splice(i, 1); continue; }
      ctx.globalAlpha = pop.life;
      ctx.font = 'bold 10px "Press Start 2P", monospace';
      ctx.textAlign = "center";
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";

    if (paused && running) {
      ctx.fillStyle = "rgba(5, 7, 14, 0.65)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = '20px "Press Start 2P", monospace';
      ctx.fillStyle = "#ffd426";
      ctx.textAlign = "center";
      ctx.fillText("PAUSED", canvas.width / 2, canvas.height / 2);
      ctx.textAlign = "left";
    }
  }

  // ==================== INPUT & UI EVENTS ====================
  const KEY_TO_DIR = {
    ArrowUp: 0, KeyW: 0,
    ArrowDown: 1, KeyS: 1,
    ArrowLeft: 2, KeyA: 2,
    ArrowRight: 3, KeyD: 3,
  };

  window.addEventListener("keydown", (e) => {
    // Secret F9 toggle for lab viva engine inspector
    if (e.code === "F9") {
      e.preventDefault();
      vivaInspector.classList.toggle("hidden");
      return;
    }

    // Only ignore keyboard shortcuts while visibly typing inside the name input
    const isTypingName =
      !overlay.classList.contains("hidden") &&
      !overlayStart.classList.contains("hidden") &&
      document.activeElement === startNameInput;
    if (isTypingName) return;

    if (e.code in KEY_TO_DIR) {
      e.preventDefault();
      queueDirection(KEY_TO_DIR[e.code]);
      return;
    }
    if ((e.code === "KeyP" || e.key === "p" || e.key === "P") && running) {
      e.preventDefault();
      togglePause();
    } else if (e.code === "KeyR" || e.key === "r" || e.key === "R") {
      e.preventDefault();
      fullReset();
    } else if (e.code === "KeyF" || e.key === "f" || e.key === "F") {
      e.preventDefault();
      toggleFullscreen();
    } else if (e.code === "Escape" && crtHousing.classList.contains("pseudo-fullscreen")) {
      e.preventDefault();
      exitPseudoFullscreen();
    } else if (e.code === "Space" && !overlayLevelClear.classList.contains("hidden")) {
      e.preventDefault();
      loadLevel(state.level + 1, true);
    }
  });

  function togglePause() {
    if (!running) return;
    paused = !paused;
    document.getElementById("btnPause").textContent = paused ? "RESUME" : "PAUSE";
    document.getElementById("btnPause").classList.toggle("active", paused);
  }

  let nativeFsActive = false;

  function isFullscreenActive() {
    return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      crtHousing.classList.contains("pseudo-fullscreen")
    );
  }

  function syncFullscreenButtons() {
    const active = isFullscreenActive();
    btnFullscreen.textContent = active ? "EXIT FULL" : "FULLSCREEN";
    btnFullscreen.classList.toggle("active", active);
    btnFsDeck.textContent = active ? "✕ EXIT" : "⛶ FULL";
    btnFsDeck.classList.toggle("active", active);
  }

  function exitPseudoFullscreen() {
    crtHousing.classList.remove("pseudo-fullscreen");
    document.body.classList.remove("fs-locked");
    syncFullscreenButtons();
  }

  function toggleFullscreen() {
    if (isFullscreenActive()) {
      exitPseudoFullscreen();
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        try {
          if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        } catch (_) {}
      }
      return;
    }

    // Activate immersive viewport fullscreen immediately (0ms, works on iOS Safari & all webviews)
    crtHousing.classList.add("pseudo-fullscreen");
    document.body.classList.add("fs-locked");
    syncFullscreenButtons();

    // Also request true OS Fullscreen asynchronously (never blocks if browser leaves promise pending)
    const reqFs = crtHousing.requestFullscreen || crtHousing.webkitRequestFullscreen;
    if (reqFs) {
      try {
        const p = reqFs.call(crtHousing);
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch (_) {}
    }
  }

  function onNativeFullscreenChange() {
    const nowNative = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (nativeFsActive && !nowNative) {
      // User exited native OS fullscreen (e.g. via ESC) — also clear pseudo-fullscreen cleanly
      exitPseudoFullscreen();
    } else {
      syncFullscreenButtons();
    }
    nativeFsActive = nowNative;
  }

  document.addEventListener("fullscreenchange", onNativeFullscreenChange);
  document.addEventListener("webkitfullscreenchange", onNativeFullscreenChange);
  btnFullscreen.addEventListener("click", toggleFullscreen);
  btnFsDeck.addEventListener("click", toggleFullscreen);

  startNameInput.addEventListener("input", () => {
    nameError.textContent = "";
    startNameInput.classList.remove("input-shake");
  });

  // Start Form — enforces required Player Name before playing!
  startForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!setPlayerName(startNameInput.value)) {
      nameError.textContent = "Please enter your name to start playing!";
      startNameInput.classList.remove("input-shake");
      void startNameInput.offsetWidth;
      startNameInput.classList.add("input-shake");
      startNameInput.focus();
      return;
    }
    nameError.textContent = "";
    loadLevel(selectedStartLevel, true);
  });

  document.querySelectorAll("#startStagePicker .stage-card").forEach((card) => {
    card.addEventListener("click", () => {
      const lvl = Number(card.dataset.level);
      syncStageSelection(lvl);
      loadLevel(lvl, false);
    });
  });

  document.querySelectorAll(".lvl-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lvl = Number(btn.dataset.level);
      syncStageSelection(lvl);
      if (!playerName) {
        loadLevel(lvl, false);
        showStartOverlay();
        return;
      }
      loadLevel(lvl, true);
    });
  });

  document.getElementById("btnPlayAgain").addEventListener("click", () => loadLevel(selectedStartLevel, true));
  document.getElementById("btnEndReset").addEventListener("click", fullReset);
  document.getElementById("btnSwitchPlayer").addEventListener("click", () => showStartOverlay(true));
  document.getElementById("btnRestart").addEventListener("click", fullReset);
  document.getElementById("btnNextLevel").addEventListener("click", () => loadLevel(state.level + 1, true));
  document.getElementById("btnPause").addEventListener("click", togglePause);

  document.getElementById("btnAudio").addEventListener("click", (e) => {
    sfx.enabled = !sfx.enabled;
    e.target.textContent = sfx.enabled ? "SFX: ON" : "SFX: OFF";
    e.target.classList.toggle("active", sfx.enabled);
  });

  document.getElementById("btnCrt").addEventListener("click", (e) => {
    const on = crtBezel.classList.toggle("crt-on");
    e.target.textContent = on ? "CRT: ON" : "CRT: OFF";
    e.target.classList.toggle("active", on);
  });

  // Instant zero-delay touch & mouse D-Pad buttons
  document.querySelectorAll(".dpad-btn").forEach((btn) => {
    const triggerDir = (e) => {
      e.preventDefault();
      queueDirection(Number(btn.dataset.dir));
      btn.classList.add("pressed");
      setTimeout(() => btn.classList.remove("pressed"), 120);
    };
    btn.addEventListener("pointerdown", triggerDir);
  });

  // Direct Touch Swipe Gesture Controls on the Maze Canvas
  let touchStartX = null;
  let touchStartY = null;
  const SWIPE_THRESHOLD = 22;

  canvas.addEventListener(
    "touchstart",
    (e) => {
      if (!e.touches || !e.touches.length) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );

  canvas.addEventListener(
    "touchmove",
    (e) => {
      if (touchStartX === null || touchStartY === null || !e.touches || !e.touches.length) return;
      const dx = e.touches[0].clientX - touchStartX;
      const dy = e.touches[0].clientY - touchStartY;
      if (Math.abs(dx) < SWIPE_THRESHOLD && Math.abs(dy) < SWIPE_THRESHOLD) return;

      e.preventDefault();
      if (Math.abs(dx) > Math.abs(dy)) {
        queueDirection(dx > 0 ? 3 : 2); // Right / Left
      } else {
        queueDirection(dy > 0 ? 1 : 0); // Down / Up
      }
      // Reset origin so continuous swiping turns smoothly without lifting thumb!
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    },
    { passive: false }
  );

  canvas.addEventListener(
    "touchend",
    () => {
      touchStartX = null;
      touchStartY = null;
    },
    { passive: true }
  );

  document.querySelectorAll("#lbFilters .lb-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("#lbFilters .lb-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      fetchLeaderboard(tab.dataset.stage);
    });
  });

  // ==================== BOOT ====================
  async function boot() {
    await detectBackendMode();

    // Restore last entered player name into input (still requires pressing Start)
    try {
      const savedName = localStorage.getItem(PLAYER_NAME_KEY);
      if (savedName) {
        startNameInput.value = savedName;
        activePlayerDisplay.textContent = savedName.toUpperCase();
      }
    } catch (_) {}

    await loadLevel(1, false);
    await fetchLeaderboard("all");
    showStartOverlay();
    requestAnimationFrame(renderFrame);
  }

  boot();
})();
