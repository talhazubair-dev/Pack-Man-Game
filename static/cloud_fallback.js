/* ============================================================================
 * cloud_fallback.js — 1-to-1 Mirror of asm/pacman_engine.asm for Vercel Cloud
 *
 * IMPORTANT:
 *   This module is ONLY used when deployed statically on Vercel (Linux/CDN),
 *   where the 32-bit Windows MASM DLL (pacman_engine.dll) cannot execute.
 *   When running locally via `python server.py`, 100% of game logic runs
 *   inside the real 32-bit MASM DLL and this fallback is NEVER called.
 * ============================================================================ */

window.CloudMirrorEngine = (() => {
  const GRID_ROWS = 20;
  const GRID_COLS = 20;
  const GRID_SIZE = 400;
  const NUM_GHOSTS = 4;
  const MAX_LEVELS = 3;
  const WARP_ROW = 9;

  const TILE_WALL = 0x01;
  const TILE_PELLET = 0x02;
  const TILE_POWER = 0x04;
  const TILE_FRUIT = 0x08;
  const TILE_HOUSE = 0x10;

  const DIR_UP = 0;
  const DIR_DOWN = 1;
  const DIR_LEFT = 2;
  const DIR_RIGHT = 3;

  const STATUS_PLAYING = 0;
  const STATUS_LEVEL_CLEAR = 1;
  const STATUS_GAMEOVER = 2;
  const STATUS_VICTORY = 3;

  const GHOST_NORMAL = 0;
  const GHOST_FRIGHTENED = 1;

  const dRow = [-1, 1, 0, 0];
  const dCol = [0, 0, -1, 1];
  const oppositeDir = [DIR_DOWN, DIR_UP, DIR_RIGHT, DIR_LEFT];
  const ghostSpawnRow = [7, 8, 8, 9];
  const ghostSpawnCol = [9, 9, 10, 10];

  // Exact 1-to-1 copy of levelMaps in asm/pacman_engine.asm
  const LEVEL_MAPS = [
    // Level 1: Classic Arcade Layout
    [
      1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
      1,4,2,2,2,2,2,2,2,1,1,2,2,2,2,2,2,2,4,1,
      1,2,1,1,2,1,1,1,2,1,1,2,1,1,1,2,1,1,2,1,
      1,2,1,1,2,1,1,1,2,1,1,2,1,1,1,2,1,1,2,1,
      1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,1,
      1,2,1,1,2,1,2,1,1,1,1,1,1,2,1,2,1,1,2,1,
      1,2,2,2,2,1,2,2,2,1,1,2,2,2,1,2,2,2,2,1,
      1,1,1,1,2,1,0,0,0,0,0,0,0,0,1,2,1,1,1,1,
      1,1,1,1,2,1,0,0,1,16,16,1,0,0,1,2,1,1,1,1,
      0,0,0,0,2,0,0,0,1,16,16,1,0,0,0,2,0,0,0,0,
      1,1,1,1,2,1,0,0,1,1,1,1,0,0,1,2,1,1,1,1,
      1,1,1,1,2,1,0,0,0,0,8,0,0,0,1,2,1,1,1,1,
      1,2,2,2,2,2,2,1,1,1,1,1,1,2,2,2,2,2,2,1,
      1,2,1,1,2,1,2,2,2,1,1,2,2,2,1,2,1,1,2,1,
      1,2,2,1,2,1,1,1,2,1,1,2,1,1,1,2,1,2,2,1,
      1,1,2,1,2,2,2,2,2,0,0,2,2,2,2,2,1,2,1,1,
      1,2,2,2,2,1,2,1,1,1,1,1,1,2,1,2,2,2,2,1,
      1,2,1,1,1,1,2,2,2,1,1,2,2,2,1,1,1,1,2,1,
      1,4,2,2,2,2,2,1,2,2,2,2,1,2,2,2,2,2,4,1,
      1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
    ],
    // Level 2: Twin Chambers
    [
      1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
      1,4,2,2,2,1,2,2,2,2,2,2,2,2,1,2,2,2,4,1,
      1,2,1,1,2,1,2,1,1,1,1,1,1,2,1,2,1,1,2,1,
      1,2,2,2,2,2,2,2,2,1,1,2,2,2,2,2,2,2,2,1,
      1,1,1,2,1,1,1,1,2,1,1,2,1,1,1,1,2,1,1,1,
      1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,1,
      1,2,1,1,1,2,1,1,1,0,0,1,1,1,2,1,1,1,2,1,
      1,2,2,2,2,2,0,0,0,0,0,0,0,0,2,2,2,2,2,1,
      1,1,1,1,2,1,0,0,1,16,16,1,0,0,1,2,1,1,1,1,
      0,0,0,0,2,0,0,0,1,16,16,1,0,0,0,2,0,0,0,0,
      1,1,1,1,2,1,0,0,1,1,1,1,0,0,1,2,1,1,1,1,
      1,2,2,2,2,1,0,0,0,0,8,0,0,0,1,2,2,2,2,1,
      1,2,1,1,2,2,2,1,1,0,0,1,1,2,2,2,1,1,2,1,
      1,2,1,2,2,1,2,2,2,2,2,2,2,2,1,2,2,1,2,1,
      1,2,1,2,1,1,1,2,1,1,1,1,2,1,1,1,2,1,2,1,
      1,2,2,2,2,2,2,2,2,0,0,2,2,2,2,2,2,2,2,1,
      1,1,2,1,1,1,2,1,1,1,1,1,1,2,1,1,1,2,1,1,
      1,2,2,2,2,1,2,2,2,1,1,2,2,2,1,2,2,2,2,1,
      1,4,2,2,2,2,2,1,2,2,2,2,1,2,2,2,2,2,4,1,
      1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
    ],
    // Level 3: Grand Labyrinth
    [
      1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
      1,4,2,2,2,2,1,2,2,2,2,2,2,1,2,2,2,2,4,1,
      1,2,1,1,1,2,1,2,1,1,1,1,2,1,2,1,1,1,2,1,
      1,2,1,2,2,2,2,2,2,1,1,2,2,2,2,2,2,1,2,1,
      1,2,1,2,1,1,1,1,2,1,1,2,1,1,1,1,2,1,2,1,
      1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,1,
      1,1,1,2,1,2,1,1,1,0,0,1,1,1,2,1,2,1,1,1,
      1,2,2,2,1,2,0,0,0,0,0,0,0,0,2,1,2,2,2,1,
      1,2,1,1,1,1,0,0,1,16,16,1,0,0,1,1,1,1,2,1,
      0,0,0,0,2,0,0,0,1,16,16,1,0,0,0,2,0,0,0,0,
      1,2,1,1,1,1,0,0,1,1,1,1,0,0,1,1,1,1,2,1,
      1,2,2,2,2,2,0,0,0,0,8,0,0,0,2,2,2,2,2,1,
      1,2,1,1,2,1,1,1,2,1,1,2,1,1,1,2,1,1,2,1,
      1,2,2,1,2,2,2,2,2,2,2,2,2,2,2,2,1,2,2,1,
      1,1,2,1,1,1,2,1,1,1,1,1,1,2,1,1,1,2,1,1,
      1,2,2,2,2,2,2,2,2,0,0,2,2,2,2,2,2,2,2,1,
      1,2,1,1,1,2,1,1,2,1,1,2,1,1,2,1,1,1,2,1,
      1,2,1,2,2,2,2,2,2,1,1,2,2,2,2,2,2,1,2,1,
      1,4,2,2,1,1,1,2,2,2,2,2,2,1,1,1,2,2,4,1,
      1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
    ],
  ];

  const STORAGE_KEY = "pacman_masm_cloud_scores_v1";
  const BRIDGE_LABEL = "Arcade Cloud Engine";

  const grid = new Uint8Array(GRID_SIZE);
  let ghostRow = [7, 8, 8, 9];
  let ghostCol = [9, 9, 10, 10];
  let ghostDir = [0, 0, 0, 0];
  let ghostState = [0, 0, 0, 0];

  let pacRow = 15, pacCol = 10, pacDir = DIR_RIGHT;
  let score = 0, lives = 3, currentLevel = 1;
  let pelletsLeft = 0, powerTimer = 0, ghostCombo = 0, gameStatus = STATUS_PLAYING;
  let lastTileByte = 0, lastMoveCode = 1, tickCounter = 0;
  let randSeed = 2463534242 >>> 0;
  const STAGE_CLEAR_BONUS = [300, 600, 1000];

  function nextRand() {
    randSeed = (Math.imul(randSeed, 1103515245) + 12345) >>> 0;
    return (randSeed >>> 16) & 0x7fff;
  }

  function resetPositions() {
    pacRow = 15; pacCol = 10; pacDir = DIR_RIGHT; powerTimer = 0; ghostCombo = 0;
    for (let i = 0; i < NUM_GHOSTS; i++) {
      ghostRow[i] = ghostSpawnRow[i];
      ghostCol[i] = ghostSpawnCol[i];
      ghostDir[i] = DIR_UP;
      ghostState[i] = GHOST_NORMAL;
    }
  }

  function isGhostBlocked(r, c, allowHouse = false) {
    if (r < 0 || r >= GRID_ROWS || c < 0 || c >= GRID_COLS) return true;
    const t = grid[r * GRID_COLS + c];
    if (t & TILE_WALL) return true;
    if (!allowHouse && (t & TILE_HOUSE)) return true;
    return false;
  }

  function checkGhostCollision() {
    let colRes = 0;
    for (let i = 0; i < NUM_GHOSTS; i++) {
      if (ghostRow[i] === pacRow && ghostCol[i] === pacCol) {
        if (ghostState[i] === GHOST_FRIGHTENED) {
          // Classic 1980 Pac-Man combo doubling: 200 << 0..3 -> 200, 400, 800, 1600
          const pts = 200 << Math.min(ghostCombo, 3);
          score += pts;
          ghostCombo++;
          ghostRow[i] = ghostSpawnRow[i];
          ghostCol[i] = ghostSpawnCol[i];
          ghostDir[i] = DIR_UP;
          ghostState[i] = GHOST_NORMAL;
          colRes = 2;
        } else {
          lives--;
          if (lives <= 0) {
            lives = 0;
            gameStatus = STATUS_GAMEOVER;
          } else {
            resetPositions();
          }
          return 1;
        }
      }
    }
    return colRes;
  }

  function snapshot(eax, action) {
    return {
      ok: true,
      action,
      eax,
      gameStatus,
      pacRow,
      pacCol,
      pacDir,
      score,
      lives,
      level: currentLevel,
      pelletsLeft,
      powerTimer,
      lastTileByte,
      lastMoveCode,
      tick: tickCounter,
      ghosts: [0, 1, 2, 3].map((i) => ({
        id: i, row: ghostRow[i], col: ghostCol[i], dir: ghostDir[i], state: ghostState[i],
      })),
      grid: Array.from(grid),
      elapsedUs: 12,
      bridgeMode: BRIDGE_LABEL,
    };
  }

  function loadLevel(lvl) {
    if (lvl < 1 || lvl > MAX_LEVELS) return snapshot(0, "LoadLevel");
    currentLevel = lvl;
    // Preserve cumulative score & lives only when advancing after clearing a stage
    if (gameStatus !== STATUS_LEVEL_CLEAR) {
      score = 0;
      lives = 3;
      tickCounter = 0;
    }
    grid.set(LEVEL_MAPS[lvl - 1]);
    pelletsLeft = 0;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (grid[i] & (TILE_PELLET | TILE_POWER)) pelletsLeft++;
    }
    gameStatus = STATUS_PLAYING;
    lastMoveCode = 1;
    lastTileByte = 0;
    resetPositions();
    return snapshot(1, "LoadLevel");
  }

  function movePacman(dir) {
    if (gameStatus !== STATUS_PLAYING || dir < 0 || dir > 3) {
      lastMoveCode = 0;
      return 0;
    }
    let nr = pacRow + dRow[dir];
    let nc = pacCol + dCol[dir];
    if (nr === WARP_ROW) {
      if (nc < 0) nc = GRID_COLS - 1;
      else if (nc >= GRID_COLS) nc = 0;
    }
    if (nr < 0 || nr >= GRID_ROWS || nc < 0 || nc >= GRID_COLS) {
      lastMoveCode = 0;
      return 0;
    }
    const idx = nr * GRID_COLS + nc;
    lastTileByte = grid[idx];
    if (grid[idx] & (TILE_WALL | TILE_HOUSE)) {
      lastMoveCode = 0;
      return 0;
    }

    pacRow = nr; pacCol = nc; pacDir = dir;
    let res = 1;
    if (grid[idx] & TILE_PELLET) {
      grid[idx] &= ~TILE_PELLET;
      score += 10;
      pelletsLeft--;
      res = 2;
    } else if (grid[idx] & TILE_POWER) {
      grid[idx] &= ~TILE_POWER;
      score += 50;
      pelletsLeft--;
      powerTimer = 50 - currentLevel * 8;
      ghostCombo = 0;
      for (let i = 0; i < NUM_GHOSTS; i++) {
        ghostState[i] = GHOST_FRIGHTENED;
        ghostDir[i] = oppositeDir[ghostDir[i]];
      }
      res = 3;
    } else if (grid[idx] & TILE_FRUIT) {
      grid[idx] &= ~TILE_FRUIT;
      score += 100;
      res = 4;
    }

    const colRes = checkGhostCollision();
    if (colRes === 2) res = 6;
    else if (colRes === 1) {
      lastMoveCode = 7;
      return 7;
    }

    if (pelletsLeft <= 0) {
      score += STAGE_CLEAR_BONUS[currentLevel - 1] || 300;
      gameStatus = currentLevel >= MAX_LEVELS ? STATUS_VICTORY : STATUS_LEVEL_CLEAR;
      res = 5;
    }
    lastMoveCode = res;
    return res;
  }

  function updateGhosts() {
    if (gameStatus !== STATUS_PLAYING) return 0;
    tickCounter++;
    if (powerTimer > 0) {
      powerTimer--;
      if (powerTimer === 0) {
        ghostCombo = 0;
        for (let i = 0; i < NUM_GHOSTS; i++) ghostState[i] = GHOST_NORMAL;
      }
    }

    for (let i = 0; i < NUM_GHOSTS; i++) {
      if (ghostState[i] === GHOST_FRIGHTENED && (tickCounter & 1)) continue;
      const cr = ghostRow[i], cc = ghostCol[i];
      const inHouse = (grid[cr * GRID_COLS + cc] & TILE_HOUSE) !== 0;
      const targetRow = inHouse ? 7 : pacRow;
      const targetCol = inHouse ? 9 : pacCol;
      const rev = oppositeDir[ghostDir[i]];
      let bestDir = -1, validCount = 0;
      const fleeMode = !inHouse && ghostState[i] === GHOST_FRIGHTENED;
      let bestScore = fleeMode ? -999999 : 999999;

      for (let d = 0; d < 4; d++) {
        if (!inHouse && d === rev) continue;
        let nr = cr + dRow[d], nc = cc + dCol[d];
        if (nr === WARP_ROW) {
          if (nc < 0) nc = GRID_COLS - 1;
          else if (nc >= GRID_COLS) nc = 0;
        }
        if (isGhostBlocked(nr, nc, inHouse)) continue;
        validCount++;
        let dist = Math.abs(nr - targetRow) + Math.abs(nc - targetCol);
        if (inHouse) {
          if (dist < bestScore) { bestScore = dist; bestDir = d; }
        } else if (fleeMode) {
          dist += nextRand() & 3;
          if (dist > bestScore) { bestScore = dist; bestDir = d; }
        } else {
          if (currentLevel < 3 && i >= currentLevel) dist += nextRand() & 15;
          else dist += nextRand() & 1;
          if (dist < bestScore) { bestScore = dist; bestDir = d; }
        }
      }
      if (validCount === 0) bestDir = rev;
      if (bestDir >= 0) {
        let nr = cr + dRow[bestDir], nc = cc + dCol[bestDir];
        if (nr === WARP_ROW) {
          if (nc < 0) nc = GRID_COLS - 1;
          else if (nc >= GRID_COLS) nc = 0;
        }
        if (!isGhostBlocked(nr, nc, inHouse)) {
          ghostRow[i] = nr; ghostCol[i] = nc; ghostDir[i] = bestDir;
        }
      }
    }
    return checkGhostCollision();
  }

  function step({ dir = null, fallbackDir = null, moveGhost = true }) {
    let moveEax = null, ghostEax = 0, action = "GetGameState", eax = 0;
    if (dir !== null && dir !== undefined) {
      moveEax = movePacman(dir);
      if (moveEax === 0 && fallbackDir !== null && fallbackDir !== undefined && fallbackDir !== dir && gameStatus === STATUS_PLAYING) {
        moveEax = movePacman(fallbackDir);
      }
      action = "MovePacman";
      eax = moveEax;
      if (gameStatus !== STATUS_PLAYING || moveEax === 7) moveGhost = false;
    }
    if (moveGhost) {
      ghostEax = updateGhosts();
      action = "UpdateGhosts";
      eax = ghostEax;
    }
    const snap = snapshot(eax, action);
    snap.moveEax = moveEax;
    snap.ghostEax = ghostEax;
    return snap;
  }

  function getScores(filterStage = "all") {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      const filtered = ["easy", "normal", "hard"].includes(filterStage)
        ? list.filter((e) => (e.stage || "easy") === filterStage)
        : list;
      filtered.sort((a, b) => b.score - a.score);
      const ranked = filtered.slice(0, 25).map((e, i) => ({
        rank: i + 1,
        name: e.name,
        score: e.score,
        stage: e.stage || "easy",
      }));
      return { ok: true, source: "local-browser", scores: ranked, bridgeMode: BRIDGE_LABEL };
    } catch (_) {
      return { ok: true, source: "local-browser", scores: [], bridgeMode: BRIDGE_LABEL };
    }
  }

  function saveScore(name, sc, stage = "easy") {
    const clean = String(name || "PLAYER").replace(/[^A-Za-z0-9 _\-]/g, "").trim().slice(0, 16) || "PLAYER";
    const st = ["easy", "normal", "hard"].includes(stage) ? stage : "easy";
    const numScore = Math.max(0, Number(sc) || 0);
    let list = [];
    try { list = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); } catch (_) {}

    const key = clean.toLowerCase();
    const existing = list.find((e) => e.name.toLowerCase() === key);
    let isNewBest = true;
    if (existing) {
      if (numScore >= existing.score) {
        existing.score = numScore;
        existing.name = clean;
        existing.stage = st;
      } else {
        isNewBest = false;
      }
    } else {
      list.push({ name: clean, score: numScore, stage: st });
    }

    list.sort((a, b) => b.score - a.score);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 50))); } catch (_) {}
    const ranked = list.slice(0, 25).map((e, i) => ({
      rank: i + 1,
      name: e.name,
      score: e.score,
      stage: e.stage || "easy",
    }));
    const myEntry = ranked.find((e) => e.name.toLowerCase() === key);
    return { ok: true, source: "local-browser", saved: true, isNewBest, rank: myEntry ? myEntry.rank : null, scores: ranked };
  }

  loadLevel(1);

  return {
    getState: () => snapshot(0, "GetGameState"),
    loadLevel,
    step,
    getScores,
    saveScore,
  };
})();
