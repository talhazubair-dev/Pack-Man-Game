/* ============================================================================
 * game.js — 60fps Retro CRT Pac-Man Renderer & Pure WebAudio SFX
 *
 * IMPORTANT ARCHITECTURE NOTE:
 *   This file contains ZERO game logic! It never decides wall collisions,
 *   pellet counts, scoring, ghost AI paths, lives, or level transitions.
 *   Every single tick calls /api/step -> 32-bit MASM pacman_engine.dll
 *   (MovePacman + UpdateGhosts + GetGameState) and renders the returned
 *   20x20 bit-packed mazeGrid & ghost coordinates with smooth 60fps animation.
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

  const MOVE_LABELS = {
    0: "MOVE_WALL (Blocked)",
    1: "MOVE_OK",
    2: "MOVE_PELLET (+10)",
    3: "MOVE_POWER (+50)",
    4: "MOVE_FRUIT (+100)",
    5: "MOVE_LEVEL_CLEAR",
    6: "MOVE_ATE_GHOST (+200)",
    7: "MOVE_LOST_LIFE (-1)",
  };

  const GHOST_COLORS = ["#ff2e4c", "#ff8fd4", "#2ee8ff", "#ff9f2e"];

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const TILE_PX = canvas.width / GRID_COLS; // 30px per tile (600x600)

  // DOM References
  const hudScore = document.getElementById("hudScore");
  const hudLevel = document.getElementById("hudLevel");
  const hudPellets = document.getElementById("hudPellets");
  const hudPowerBar = document.getElementById("hudPowerBar");
  const hudLives = document.getElementById("hudLives");
  const crtBezel = document.getElementById("crtBezel");

  const overlay = document.getElementById("overlay");
  const overlayStart = document.getElementById("overlayStart");
  const overlayLevelClear = document.getElementById("overlayLevelClear");
  const overlayEnd = document.getElementById("overlayEnd");
  const levelClearTitle = document.getElementById("levelClearTitle");
  const levelClearSub = document.getElementById("levelClearSub");
  const endKicker = document.getElementById("endKicker");
  const endTitle = document.getElementById("endTitle");
  const finalScoreVal = document.getElementById("finalScoreVal");
  const scoreForm = document.getElementById("scoreForm");
  const playerNameInput = document.getElementById("playerNameInput");
  const saveFeedback = document.getElementById("saveFeedback");

  // Telemetry DOM
  const telLatency = document.getElementById("telLatency");
  const telAction = document.getElementById("telAction");
  const telEax = document.getElementById("telEax");
  const telCoord = document.getElementById("telCoord");
  const telOffset = document.getElementById("telOffset");
  const telTileHex = document.getElementById("telTileHex");
  const telBridge = document.getElementById("telBridge");
  const bitChips = [0, 1, 2, 3, 4].map((i) => document.getElementById(`bit${i}`));
  const leaderboardList = document.getElementById("leaderboardList");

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
      const notes = [440, 392, 349, 311, 261, 196];
      notes.forEach((n, i) => this.tone(n, n * 0.88, 0.11, "sawtooth", 0.09, i * 0.09));
    }
    levelClear() {
      const notes = [523, 659, 784, 1046, 784, 1046];
      notes.forEach((n, i) => this.tone(n, n * 1.02, 0.11, "square", 0.08, i * 0.09));
    }
    startJingle() {
      const notes = [261, 523, 392, 329, 523, 392, 329];
      notes.forEach((n, i) => this.tone(n, n, 0.09, "square", 0.07, i * 0.085));
    }
  }
  const sfx = new ArcadeAudio();

  // ==================== CLIENT RENDER & INPUT STATE ====================
  let state = null;
  let prevState = null;
  let lastStepAt = performance.now();
  let stepIntervalMs = 155;
  let running = false;
  let paused = false;
  let stepInFlight = false;
  let desiredDir = 3; // Buffered direction (0=U, 1=D, 2=L, 3=R)
  let currentDir = 3;
  let maxPowerForLevel = 42;

  // Juice effects (particles & floating score popups)
  const particles = [];
  const popups = [];

  function spawnParticles(col, row, color, count = 10) {
    const cx = (col + 0.5) * TILE_PX;
    const cy = (row + 0.5) * TILE_PX;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const speed = 1.2 + Math.random() * 2.8;
      particles.push({
        x: cx,
        y: cy,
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
      text,
      color,
      life: 1.0,
    });
  }

  // ==================== API CALLS TO MASM32 BRIDGE (OR VERCEL CLOUD MIRROR) ====================
  let useCloudMirror = false;

  async function detectBackendMode() {
    try {
      const res = await fetch("/api/state", { headers: { Accept: "application/json" } });
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("application/json")) {
        useCloudMirror = false;
        return;
      }
    } catch (_) {
      /* fall through to cloud mirror */
    }
    useCloudMirror = Boolean(window.CloudMirrorEngine);
  }

  async function apiFetch(url, options = {}) {
    if (useCloudMirror && window.CloudMirrorEngine) {
      const body = options.body ? JSON.parse(options.body) : {};
      if (url === "/api/state") return window.CloudMirrorEngine.getState();
      if (url === "/api/level") return window.CloudMirrorEngine.loadLevel(Number(body.level || 1));
      if (url === "/api/step") return window.CloudMirrorEngine.step(body);
      if (url === "/api/scores" && options.method === "POST") {
        return window.CloudMirrorEngine.saveScore(body.name, body.score);
      }
      if (url === "/api/scores") return window.CloudMirrorEngine.getScores();
    }
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    return res.json();
  }

  async function refreshLeaderboard() {
    try {
      const data = await apiFetch("/api/scores");
      renderLeaderboard(data.scores || []);
    } catch (_) {
      /* ignore transient */
    }
  }

  function renderLeaderboard(scores) {
    if (!scores.length) {
      leaderboardList.innerHTML = `<li class="lb-empty">No scores recorded yet. Be the first!</li>`;
      return;
    }
    leaderboardList.innerHTML = scores
      .map(
        (s, idx) => `
        <li class="${idx === 0 ? "top1" : ""}">
          <span class="lb-rank">#${idx + 1}</span>
          <span class="lb-name">${escapeHtml(s.name)}</span>
          <span class="lb-score">${String(s.score).padStart(6, "0")}</span>
        </li>`
      )
      .join("");
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function updateLevelSpeed(lvl) {
    stepIntervalMs = lvl === 1 ? 155 : lvl === 2 ? 135 : 118;
    maxPowerForLevel = 50 - lvl * 8;
    document.querySelectorAll(".lvl-pill").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.level) === lvl);
    });
  }

  async function loadLevel(levelNum, autoStart = false) {
    const data = await apiFetch("/api/level", {
      method: "POST",
      body: JSON.stringify({ level: levelNum }),
    });
    prevState = data;
    state = data;
    desiredDir = 3;
    currentDir = 3;
    lastStepAt = performance.now();
    updateLevelSpeed(data.level);
    updateHudAndTelemetry(data);

    if (autoStart) {
      hideAllOverlays();
      running = true;
      paused = false;
      document.getElementById("btnPause").textContent = "PAUSE";
      sfx.startJingle();
    }
  }

  // ==================== OVERLAY MANAGEMENT ====================
  function hideAllOverlays() {
    overlay.classList.add("hidden");
    overlayStart.classList.add("hidden");
    overlayLevelClear.classList.add("hidden");
    overlayEnd.classList.add("hidden");
  }

  function showLevelClear(lvl) {
    running = false;
    overlay.classList.remove("hidden");
    overlayStart.classList.add("hidden");
    overlayEnd.classList.add("hidden");
    overlayLevelClear.classList.remove("hidden");
    levelClearTitle.textContent = `LEVEL ${lvl} CLEARED!`;
    levelClearSub.textContent = `Score: ${state.score} · Get ready for Stage ${lvl + 1} (faster & smarter ghosts).`;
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
    endTitle.textContent = isVictory ? "ARCADE CHAMPION!" : "INSERT COIN";
    finalScoreVal.textContent = String(state.score).padStart(6, "0");
    saveFeedback.textContent = "";
    scoreForm.querySelector("button").disabled = false;
    if (isVictory) sfx.levelClear();
  }

  // ==================== HUD & LIVE x86 TELEMETRY ====================
  function updateHudAndTelemetry(d) {
    hudScore.textContent = String(d.score).padStart(6, "0");
    hudLevel.textContent = `LVL 0${d.level}`;
    hudPellets.textContent = String(d.pelletsLeft);

    const pct = Math.max(0, Math.min(100, (d.powerTimer / maxPowerForLevel) * 100));
    hudPowerBar.style.width = `${pct}%`;

    hudLives.innerHTML = "";
    for (let i = 0; i < Math.max(0, d.lives); i++) {
      const icon = document.createElement("span");
      icon.className = "life-icon";
      hudLives.appendChild(icon);
    }

    // Oscilloscope Hardware Telemetry
    telLatency.textContent = `${d.elapsedUs ?? 0} µs`;
    const moveCode = d.moveEax !== undefined && d.moveEax !== null ? d.moveEax : d.lastMoveCode;
    telAction.textContent = d.action || "MovePacman";
    const eaxHex = ((d.eax >>> 0).toString(16).toUpperCase().padStart(8, "0")) + "h";
    telEax.textContent = `${eaxHex}`;
    telEax.title = MOVE_LABELS[moveCode] || "";
    telCoord.textContent = `(${d.pacRow}, ${d.pacCol})`;
    telOffset.textContent = `OFF +${d.pacRow * GRID_COLS + d.pacCol}`;
    telBridge.textContent = d.bridgeMode || "pacman_engine.dll";

    // Live 8-bit Tile Byte Inspector
    const tb = d.lastTileByte & 0xff;
    const bin = tb.toString(2).padStart(8, "0");
    telTileHex.textContent = `${tb.toString(16).toUpperCase().padStart(2, "0")}h · ${bin.slice(0, 4)}_${bin.slice(4)}b`;

    bitChips.forEach((chip, bitIdx) => {
      const isSet = (tb & (1 << bitIdx)) !== 0;
      chip.classList.remove("lit", "lit-warn");
      if (isSet) {
        chip.classList.add(bitIdx === 0 || bitIdx === 4 ? "lit-warn" : "lit");
      }
    });
  }

  // ==================== MAIN DISCRETE MASM STEP ====================
  async function performEngineStep() {
    if (!running || paused || stepInFlight || !state) return;
    if (state.gameStatus !== STATUS_PLAYING) return;

    stepInFlight = true;
    try {
      // Try desired buffered direction first; if wall-blocked, retry currentDir
      // (classic arcade corner pre-turn responsiveness, 100% validated by MASM!)
      let prev = state;
      let res = await apiFetch("/api/step", {
        method: "POST",
        body: JSON.stringify({ dir: desiredDir, moveGhost: desiredDir === currentDir }),
      });

      if (desiredDir !== currentDir) {
        if (res.moveEax === 0 && res.gameStatus === STATUS_PLAYING) {
          // Desired turn was blocked by wall — continue in currentDir + tick ghosts
          res = await apiFetch("/api/step", {
            method: "POST",
            body: JSON.stringify({ dir: currentDir, moveGhost: true }),
          });
        } else {
          // Turn succeeded! Now tick ghosts cleanly
          currentDir = desiredDir;
          if (res.gameStatus === STATUS_PLAYING && res.moveEax !== 7) {
            const ghostStep = await apiFetch("/api/step", {
              method: "POST",
              body: JSON.stringify({ dir: null, moveGhost: true }),
            });
            ghostStep.moveEax = res.moveEax;
            res = ghostStep;
          }
        }
      }

      prevState = prev;
      state = res;
      lastStepAt = performance.now();
      updateHudAndTelemetry(res);

      // Audio & visual feedback strictly from MASM return codes (EAX)!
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
        spawnParticles(res.pacCol, res.pacRow, "#38e2ff", 18);
        spawnPopup(res.pacCol, res.pacRow, "+200!", "#46f08c");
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
    const pad = 4;
    const top = isWallAt(grid, r - 1, c);
    const bot = isWallAt(grid, r + 1, c);
    const lft = isWallAt(grid, r, c - 1);
    const rgt = isWallAt(grid, r, c + 1);

    // Subtle dark navy wall body
    ctx.fillStyle = "#0b1942";
    ctx.fillRect(x + (lft ? 0 : pad), y + (top ? 0 : pad), TILE_PX - (lft ? 0 : pad) - (rgt ? 0 : pad), TILE_PX - (top ? 0 : pad) - (bot ? 0 : pad));

    // Crisp glowing cobalt arcade edges only on exposed borders
    ctx.strokeStyle = "#2b73ff";
    ctx.lineWidth = 2.4;
    ctx.shadowColor = "rgba(43, 115, 255, 0.55)";
    ctx.shadowBlur = 6;
    ctx.beginPath();
    if (!top) {
      ctx.moveTo(x + (lft ? 0 : pad), y + pad);
      ctx.lineTo(x + TILE_PX - (rgt ? 0 : pad), y + pad);
    }
    if (!bot) {
      ctx.moveTo(x + (lft ? 0 : pad), y + TILE_PX - pad);
      ctx.lineTo(x + TILE_PX - (rgt ? 0 : pad), y + TILE_PX - pad);
    }
    if (!lft) {
      ctx.moveTo(x + pad, y + (top ? 0 : pad));
      ctx.lineTo(x + pad, y + TILE_PX - (bot ? 0 : pad));
    }
    if (!rgt) {
      ctx.moveTo(x + TILE_PX - pad, y + (top ? 0 : pad));
      ctx.lineTo(x + TILE_PX - pad, y + TILE_PX - (bot ? 0 : pad));
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function drawCherry(cx, cy, t) {
    const bob = Math.sin(t * 0.005) * 1.5;
    // Green stems
    ctx.strokeStyle = "#46f08c";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy + 2 + bob);
    ctx.quadraticCurveTo(cx - 1, cy - 7 + bob, cx + 4, cy - 8 + bob);
    ctx.moveTo(cx + 4, cy + 3 + bob);
    ctx.quadraticCurveTo(cx + 3, cy - 5 + bob, cx + 4, cy - 8 + bob);
    ctx.stroke();

    // Two glossy red cherries
    [
      [cx - 4.5, cy + 3.5 + bob],
      [cx + 4, cy + 4.5 + bob],
    ].forEach(([bx, by]) => {
      ctx.fillStyle = "#ff2e4c";
      ctx.beginPath();
      ctx.arc(bx, by, 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffd6de";
      ctx.beginPath();
      ctx.arc(bx - 1.5, by - 1.5, 1.3, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawPacman(px, py, dir, t) {
    const angleByDir = [ -Math.PI / 2, Math.PI / 2, Math.PI, 0 ];
    const baseAngle = angleByDir[dir] ?? 0;
    const chomp = running && !paused ? 0.08 + Math.abs(Math.sin(t * 0.02)) * 0.28 : 0.22;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(baseAngle);
    ctx.fillStyle = "#ffd426";
    ctx.shadowColor = "rgba(255, 212, 38, 0.55)";
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, TILE_PX * 0.43, chomp * Math.PI, (2 - chomp) * Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    // Tiny retro eye
    ctx.fillStyle = "#161105";
    ctx.beginPath();
    ctx.arc(2, -TILE_PX * 0.2, 1.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawGhost(gx, gy, ghost, powerTimer, t) {
    const r = TILE_PX * 0.41;
    const frightened = ghost.state === 1;
    const flashing = frightened && powerTimer > 0 && powerTimer <= 10 && Math.floor(t / 140) % 2 === 0;
    const bodyColor = frightened ? (flashing ? "#f4f6ff" : "#2448ff") : GHOST_COLORS[ghost.id % 4];
    const wave = Math.sin(t * 0.015 + ghost.id) * 1.4;

    ctx.save();
    ctx.translate(gx, gy);
    ctx.fillStyle = bodyColor;
    ctx.shadowColor = bodyColor;
    ctx.shadowBlur = frightened ? 10 : 7;

    // Classic dome + wavy 3-scallop skirt
    ctx.beginPath();
    ctx.arc(0, -2, r, Math.PI, 0, false);
    ctx.lineTo(r, r - 1);
    ctx.lineTo(r * 0.5, r - 4 + wave);
    ctx.lineTo(0, r - 1);
    ctx.lineTo(-r * 0.5, r - 4 - wave);
    ctx.lineTo(-r, r - 1);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    if (frightened) {
      // Worried pixel eyes & squiggle mouth
      ctx.fillStyle = flashing ? "#ff2e4c" : "#ffe8a3";
      ctx.fillRect(-5, -5, 3, 3);
      ctx.fillRect(2, -5, 3, 3);
      ctx.strokeStyle = flashing ? "#ff2e4c" : "#ffe8a3";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-6, 3);
      ctx.lineTo(-3, 1);
      ctx.lineTo(0, 3);
      ctx.lineTo(3, 1);
      ctx.lineTo(6, 3);
      ctx.stroke();
    } else {
      // Directional arcade eyes
      const dx = ghost.dir === 2 ? -1.8 : ghost.dir === 3 ? 1.8 : 0;
      const dy = ghost.dir === 0 ? -1.8 : ghost.dir === 1 ? 1.8 : 0;
      [-4.2, 4.2].forEach((ex) => {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.ellipse(ex, -3, 3.2, 4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#0b1a4d";
        ctx.beginPath();
        ctx.arc(ex + dx, -3 + dy, 1.7, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  function interpCoord(prevVal, currVal, alpha) {
    // Do not slide across the whole screen on warp tunnel or respawn jumps
    if (Math.abs(currVal - prevVal) > 1) return currVal;
    return prevVal + (currVal - prevVal) * alpha;
  }

  function renderFrame(now) {
    requestAnimationFrame(renderFrame);

    // Trigger next discrete MASM engine step when interval elapses
    if (running && !paused && now - lastStepAt >= stepIntervalMs) {
      performEngineStep();
    }

    // Clear CRT canvas
    ctx.fillStyle = "#05070e";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (!state || !state.grid) return;

    const grid = state.grid;
    const alpha = running && !paused ? Math.min(1, (now - lastStepAt) / stepIntervalMs) : 1;

    // 1. Draw Maze Walls, Ghost House Gate, Pellets, Power Pellets & Fruit
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const tile = grid[r * GRID_COLS + c];
        const cx = (c + 0.5) * TILE_PX;
        const cy = (r + 0.5) * TILE_PX;

        if (tile & TILE_WALL) {
          drawRoundedWallCell(grid, r, c);
        } else if (tile & TILE_HOUSE) {
          // Subtle ghost pen floor + pink laser barrier on top edge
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
          ctx.arc(cx, cy, 2.7, 0, Math.PI * 2);
          ctx.fill();
        } else if (tile & TILE_POWER) {
          const pulse = 5.2 + Math.sin(now * 0.01) * 1.6;
          ctx.fillStyle = "#ffd426";
          ctx.shadowColor = "#ffb830";
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        } else if (tile & TILE_FRUIT) {
          drawCherry(cx, cy, now);
        }
      }
    }

    // Subtle Warp Tunnel indicators on Row 9 edges
    ctx.fillStyle = "rgba(56, 226, 255, 0.35)";
    ctx.font = "bold 10px monospace";
    ctx.fillText("◄", 3, 9.5 * TILE_PX + 3);
    ctx.fillText("►", canvas.width - 11, 9.5 * TILE_PX + 3);

    // 2. Draw Interpolated Pac-Man
    const pRow = prevState ? interpCoord(prevState.pacRow, state.pacRow, alpha) : state.pacRow;
    const pCol = prevState ? interpCoord(prevState.pacCol, state.pacCol, alpha) : state.pacCol;
    drawPacman((pCol + 0.5) * TILE_PX, (pRow + 0.5) * TILE_PX, state.pacDir, now);

    // 3. Draw All 4 Interpolated Ghosts
    state.ghosts.forEach((g, idx) => {
      const pg = prevState && prevState.ghosts ? prevState.ghosts[idx] : g;
      const gRow = interpCoord(pg.row, g.row, alpha);
      const gCol = interpCoord(pg.col, g.col, alpha);
      drawGhost((gCol + 0.5) * TILE_PX, (gRow + 0.5) * TILE_PX, g, state.powerTimer, now);
    });

    // 4. Draw Particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.life -= 0.045;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    // 5. Draw Floating Score Popups
    for (let i = popups.length - 1; i >= 0; i--) {
      const pop = popups[i];
      pop.y -= 0.7;
      pop.life -= 0.025;
      if (pop.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = pop.life;
      ctx.font = 'bold 10px "Press Start 2P", monospace';
      ctx.textAlign = "center";
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";

    // Pause banner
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

  // ==================== INPUT & UI EVENT WIRING ====================
  const KEY_TO_DIR = {
    ArrowUp: 0,
    KeyW: 0,
    ArrowDown: 1,
    KeyS: 1,
    ArrowLeft: 2,
    KeyA: 2,
    ArrowRight: 3,
    KeyD: 3,
  };

  window.addEventListener("keydown", (e) => {
    if (document.activeElement === playerNameInput) return;

    if (e.code in KEY_TO_DIR) {
      e.preventDefault();
      desiredDir = KEY_TO_DIR[e.code];
      if (!running && !overlayStart.classList.contains("hidden")) {
        loadLevel(1, true);
      }
      return;
    }
    if (e.code === "KeyP" && running) {
      togglePause();
    } else if (e.code === "KeyR") {
      loadLevel(1, true);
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

  document.getElementById("btnStartGame").addEventListener("click", () => loadLevel(1, true));
  document.getElementById("btnPlayAgain").addEventListener("click", () => loadLevel(1, true));
  document.getElementById("btnRestart").addEventListener("click", () => loadLevel(1, true));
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

  document.querySelectorAll(".lvl-pill").forEach((btn) => {
    btn.addEventListener("click", () => loadLevel(Number(btn.dataset.level), true));
  });

  document.querySelectorAll(".dpad-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      desiredDir = Number(btn.dataset.dir);
      if (!running && !overlayStart.classList.contains("hidden")) {
        loadLevel(1, true);
      }
    });
  });

  scoreForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = playerNameInput.value.trim() || "PLAYER";
    const res = await apiFetch("/api/scores", {
      method: "POST",
      body: JSON.stringify({ name, score: state.score }),
    });
    if (res.ok) {
      saveFeedback.textContent = `Saved to scores.dat via MASM SaveHighScore (EAX=1)!`;
      scoreForm.querySelector("button").disabled = true;
      renderLeaderboard(res.scores || []);
    } else {
      saveFeedback.textContent = `Error writing scores.dat (EAX=0).`;
    }
  });

  // ==================== BOOT ====================
  async function boot() {
    await detectBackendMode();
    await loadLevel(1, false);
    await refreshLeaderboard();
    requestAnimationFrame(renderFrame);
  }

  boot();
})();
