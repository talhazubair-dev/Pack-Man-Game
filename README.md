# Pac-Man Arcade Game — Full-Stack 32-bit x86 Assembly (MASM) Engine

**NASTP Institute of Information Technology · COAL Lab CCP (Fall 2025, BSCS)**
- **Instructor:** Lec. Waleed
- **Group Members:** Ali Mustafa (`F2025CS022`), M Talha Zubair (`F2025CS024`), Umer Aqeel (`F2025CS010`), Sooman Khan (`F2025CS049`), Bareeha (`F2025CS007`)

---

## Architecture (Zero Game Logic Outside Assembly)

```text
[ HTML5 Canvas CRT Cabinet UI ] <-- JSON/HTTP --> [ Thin Python Flask Bridge ] <-- STDCALL --> [ pacman_engine.dll (32-bit MASM) ]
       (static/game.js)                                   (server.py)                              (asm/pacman_engine.asm)
```

- **`asm/macros.inc`** — Reusable MASM macros: `CELL_INDEX` (`row * 20 + col`), `IS_IN_BOUNDS`, `SAVE_CALLEE_REGS`, `RESTORE_CALLEE_REGS`.
- **`asm/pacman_engine.asm`** — 100% of game state & logic in 32-bit x86 Assembly:
  - Bit-packed 20×20 `mazeGrid` (`01h`=Wall, `02h`=Pellet, `04h`=Power Pellet, `08h`=Bonus Cherry, `10h`=Ghost House).
  - Parallel ghost arrays (`ghostRow`, `ghostCol`, `ghostDir`, `ghostState`) for 4 ghosts (Blinky, Pinky, Inky, Clyde).
  - Exported `STDCALL` procedures using `EBP` stack frames & `LOCAL` variables: `LoadLevel`, `MovePacman`, `UpdateGhosts`, `GetGameState`, `SaveHighScore`, `LoadHighScores`, and `GetSortedLeaderboard` (with in-place Assembly **Bubble Sort** `SortLeaderboard` using `XCHG`, stack `LOCAL` buffers, and `REP MOVSB`).
  - Optimized string instructions (`REP STOSB`, `REP MOVSB`, `REPNE SCASB`) and Win32 File I/O (`CreateFileA`, `WriteFile`, `ReadFile`, `CloseHandle`) for `scores.dat`.
- **`api/leaderboard.js`** — Vercel Serverless Function backed by **Upstash Redis** (`pacman:lb:*` sorted sets & `pacman:meta` hash) for persistent global cross-device rankings on Vercel (`EASY` / `NORMAL` / `HARD`).
- **`asm/bridge32.c`** — Tiny 32-bit C shim used automatically if running on 64-bit Python (on 32-bit Python, `server.py` calls `pacman_engine.dll` directly via `ctypes.WinDLL`).
- **`asm/viva_debug.c`** — Standalone 32-bit verification & debugger harness for live Visual Studio / GDB viva demos.

---

## Quick Build & Run

1. **Build the 32-bit MASM DLL + Viva Harness** (works with either Microsoft Visual Studio `ml.exe`/`link.exe` OR `UASM` + 32-bit MinGW):
   ```bat
   build.bat
   ```
2. **Run the automated Assembly verification suite:**
   ```bat
   viva_debug.exe
   ```
3. **Start the Full-Stack Arcade Server:**
   ```bat
   python server.py
   ```
4. Open **http://127.0.0.1:5000** in your browser!

---

## Viva Debugger Walkthrough (5-Member Split)

1. **Ali Mustafa (`F2025CS022`)** — `macros.inc` + 2D bit-packed `mazeGrid` layout (`LoadLevel`, `REP STOSB`, `REP MOVSB`).
2. **M Talha Zubair (`F2025CS024`)** — `MovePacman`: `CELL_INDEX` macro, warp tunnel wrap-around, `TEST BYTE PTR [ESI+EAX], 11h`, flags (`ZF`), and item scoring.
3. **Umer Aqeel (`F2025CS010`)** — `UpdateGhosts` & `CheckGhostCollision`: parallel ghost arrays, Manhattan distance chase/flee AI, `powerTimer`, eating ghosts vs. losing lives.
4. **Sooman Khan (`F2025CS049`)** — `SaveHighScore` & `LoadHighScores`: `REPNE SCASB` string length, `DIV 10` stack digit conversion, Win32 `CreateFileA`/`WriteFile`/`ReadFile`.
5. **Bareeha (`F2025CS007`)** — Mixed-language ABI (`GetGameState`, `STDCALL` stack cleanup via `RET N`, `ctypes.WinDLL` / `bridge32.exe` buffer exchange, and live UI telemetry).
