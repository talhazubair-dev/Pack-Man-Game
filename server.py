"""
server.py — Thin Python Flask Bridge for 32-bit MASM Pac-Man Engine
===================================================================
ZERO GAME LOGIC IN PYTHON!
Every maze rule, collision check, pellet/power/fruit score, 4-ghost AI move,
life deduction, level transition, and scores.dat file operation runs 100%
inside 32-bit x86 Assembly (pacman_engine.dll).

Bridge Mode:
  - On 32-bit Python: loads pacman_engine.dll directly via ctypes.WinDLL (stdcall).
  - On 64-bit Python: spawns bridge32.exe (32-bit C shim calling pacman_engine.dll
    via stdcall) so the app runs out-of-the-box on any Windows PC without WinError 193.
"""

import ctypes
import json
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
import webbrowser
from flask import Flask, jsonify, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DLL_PATH = os.path.join(BASE_DIR, "pacman_engine.dll")
BRIDGE32_PATH = os.path.join(BASE_DIR, "bridge32.exe")

app = Flask(__name__, static_folder=os.path.join(BASE_DIR, "static"))


class DirectWinDLLBackend:
    """Direct ctypes.WinDLL (stdcall) bridge used when running 32-bit Python."""

    def __init__(self, dll_path: str):
        self.mode = "Direct ctypes.WinDLL (32-bit Python -> pacman_engine.dll)"
        self.lock = threading.Lock()
        self.dll = ctypes.WinDLL(dll_path)

        # Configure exact STDCALL signatures matching pacman_engine.asm
        self.dll.LoadLevel.argtypes = [ctypes.c_int]
        self.dll.LoadLevel.restype = ctypes.c_int

        self.dll.MovePacman.argtypes = [ctypes.c_int]
        self.dll.MovePacman.restype = ctypes.c_int

        self.dll.UpdateGhosts.argtypes = []
        self.dll.UpdateGhosts.restype = ctypes.c_int

        self.dll.GetGameState.argtypes = [ctypes.c_char_p, ctypes.POINTER(ctypes.c_int)]
        self.dll.GetGameState.restype = ctypes.c_int

        self.dll.SaveHighScore.argtypes = [ctypes.c_char_p, ctypes.c_int]
        self.dll.SaveHighScore.restype = ctypes.c_int

        self.dll.LoadHighScores.argtypes = [ctypes.c_char_p, ctypes.c_int]
        self.dll.LoadHighScores.restype = ctypes.c_int

        self.dll.GetSortedLeaderboard.argtypes = [ctypes.c_char_p, ctypes.c_int]
        self.dll.GetSortedLeaderboard.restype = ctypes.c_int

        self.dll.LoadLevel(1)

    def _snapshot(self, ret_code: int, action: str):
        grid_buf = ctypes.create_string_buffer(400)
        stats_buf = (ctypes.c_int * 28)()
        status = self.dll.GetGameState(grid_buf, stats_buf)
        s = list(stats_buf)
        ghosts = [
            {"id": i, "row": s[12 + i], "col": s[16 + i], "dir": s[20 + i], "state": s[24 + i]}
            for i in range(4)
        ]
        return {
            "ok": True,
            "action": action,
            "eax": ret_code,
            "gameStatus": status,
            "pacRow": s[0],
            "pacCol": s[1],
            "pacDir": s[2],
            "score": s[3],
            "lives": s[4],
            "level": s[5],
            "pelletsLeft": s[6],
            "powerTimer": s[7],
            "lastTileByte": s[9],
            "lastMoveCode": s[10],
            "tick": s[11],
            "ghosts": ghosts,
            "grid": list(grid_buf.raw),
        }

    def load_level(self, level: int):
        with self.lock:
            r = self.dll.LoadLevel(level)
            return self._snapshot(r, "LoadLevel")

    def move_pacman(self, direction: int):
        with self.lock:
            r = self.dll.MovePacman(direction)
            return self._snapshot(r, "MovePacman")

    def update_ghosts(self):
        with self.lock:
            r = self.dll.UpdateGhosts()
            return self._snapshot(r, "UpdateGhosts")

    def get_state(self):
        with self.lock:
            return self._snapshot(0, "GetGameState")

    def save_high_score(self, name: str, score: int):
        with self.lock:
            r = self.dll.SaveHighScore(name.encode("ascii", errors="ignore"), int(score))
            return {"ok": True, "action": "SaveHighScore", "eax": r}

    def load_high_scores(self):
        with self.lock:
            buf = ctypes.create_string_buffer(2048)
            cnt = self.dll.GetSortedLeaderboard(buf, 2048)
            raw = buf.value.decode("ascii", errors="ignore")
            return {"ok": True, "action": "GetSortedLeaderboard", "eax": cnt, "raw": raw}


class Subprocess32Backend:
    """32-bit bridge32.exe wrapper used automatically on 64-bit Python."""

    def __init__(self, exe_path: str):
        self.exe_path = exe_path
        self.mode = "32-bit C Shim (bridge32.exe -> stdcall pacman_engine.dll)"
        self.lock = threading.Lock()
        self.proc = None
        self._spawn()

    def _spawn(self):
        self.proc = subprocess.Popen(
            [self.exe_path],
            cwd=BASE_DIR,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )

    def _cmd(self, command: str):
        with self.lock:
            if self.proc is None or self.proc.poll() is not None:
                self._spawn()
            self.proc.stdin.write(command + "\n")
            self.proc.stdin.flush()
            line = self.proc.stdout.readline()
            if not line:
                err = self.proc.stderr.read()
                raise RuntimeError(f"Empty response from bridge32.exe: {err}")
            return json.loads(line)

    def load_level(self, level: int):
        return self._cmd(f"LOAD {int(level)}")

    def move_pacman(self, direction: int):
        return self._cmd(f"MOVE {int(direction)}")

    def update_ghosts(self):
        return self._cmd("TICK")

    def get_state(self):
        return self._cmd("STATE")

    def save_high_score(self, name: str, score: int):
        return self._cmd(f"SAVE {int(score)} {name}")

    def load_high_scores(self):
        return self._cmd("SCORES")


def create_backend():
    is_32bit_python = struct.calcsize("P") == 4
    if is_32bit_python:
        if not os.path.exists(DLL_PATH):
            raise FileNotFoundError(f"Missing {DLL_PATH}. Run build.bat first.")
        return DirectWinDLLBackend(DLL_PATH)
    else:
        if not os.path.exists(BRIDGE32_PATH):
            raise FileNotFoundError(f"Missing {BRIDGE32_PATH}. Run build.bat first.")
        return Subprocess32Backend(BRIDGE32_PATH)


engine = create_backend()


STAGE_TAG_MAP = {"e": "easy", "n": "normal", "h": "hard", "easy": "easy", "normal": "normal", "hard": "hard"}


def parse_scores_raw(raw_text: str):
    best_by_player = {}
    for line in raw_text.splitlines():
        line = line.strip()
        if "," not in line:
            continue
        name_part, val = line.rsplit(",", 1)
        stage = "easy"
        if "|" in name_part:
            name, st = name_part.rsplit("|", 1)
            mapped = STAGE_TAG_MAP.get(st.lower())
            if mapped:
                stage = mapped
        else:
            name = name_part
        name = name[:16].strip() or "PLAYER"
        try:
            sc = int(val)
        except ValueError:
            continue
        key = name.lower()
        if key not in best_by_player or sc >= best_by_player[key]["score"]:
            best_by_player[key] = {"name": name, "score": sc, "stage": stage}
    entries = sorted(best_by_player.values(), key=lambda e: e["score"], reverse=True)
    for idx, entry in enumerate(entries, start=1):
        entry["rank"] = idx
    return entries[:25]


@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/static/<path:filename>")
def static_files(filename):
    return send_from_directory(app.static_folder, filename)


@app.route("/api/state", methods=["GET"])
def api_state():
    t0 = time.perf_counter()
    data = engine.get_state()
    data["elapsedUs"] = round((time.perf_counter() - t0) * 1_000_000)
    data["bridgeMode"] = engine.mode
    return jsonify(data)


@app.route("/api/level", methods=["POST"])
def api_level():
    body = request.get_json(silent=True) or {}
    level = int(body.get("level", 1))
    t0 = time.perf_counter()
    data = engine.load_level(level)
    data["elapsedUs"] = round((time.perf_counter() - t0) * 1_000_000)
    data["bridgeMode"] = engine.mode
    return jsonify(data)


@app.route("/api/step", methods=["POST"])
def api_step():
    """
    Executes one discrete game step strictly inside MASM32:
      1) Calls MovePacman(dir) if a direction (0..3) is supplied.
      2) If blocked by a wall (EAX == 0) and a fallbackDir is supplied (arcade turn
         buffering), atomically calls MovePacman(fallbackDir) in the same request.
      3) Calls UpdateGhosts() if moveGhost is true (and game is still playing).
    """
    body = request.get_json(silent=True) or {}
    direction = body.get("dir", None)
    fallback_dir = body.get("fallbackDir", None)
    move_ghost = bool(body.get("moveGhost", True))

    t0 = time.perf_counter()
    move_eax = None
    ghost_eax = 0
    data = None

    if direction is not None:
        data = engine.move_pacman(int(direction))
        move_eax = data["eax"]
        if (
            move_eax == 0
            and fallback_dir is not None
            and int(fallback_dir) != int(direction)
            and data["gameStatus"] == 0
        ):
            data = engine.move_pacman(int(fallback_dir))
            move_eax = data["eax"]
        # Stop ghost tick if Pac-Man just cleared level, died, or lost a life
        if data["gameStatus"] != 0 or move_eax == 7:
            move_ghost = False

    if move_ghost:
        data = engine.update_ghosts()
        ghost_eax = data["eax"]

    if data is None:
        data = engine.get_state()

    data["moveEax"] = move_eax
    data["ghostEax"] = ghost_eax
    data["elapsedUs"] = round((time.perf_counter() - t0) * 1_000_000)
    data["bridgeMode"] = engine.mode
    return jsonify(data)


@app.route("/api/scores", methods=["GET"])
@app.route("/api/leaderboard", methods=["GET"])
def api_get_scores():
    stage_filter = str(request.args.get("stage", "all")).lower()
    res = engine.load_high_scores()
    scores = parse_scores_raw(res.get("raw", ""))
    if stage_filter in ("easy", "normal", "hard"):
        scores = [s for s in scores if s["stage"] == stage_filter]
        for idx, s in enumerate(scores, start=1):
            s["rank"] = idx
    return jsonify({
        "ok": True,
        "configured": True,
        "source": "masm32-win32-file",
        "eax": res["eax"],
        "scores": scores,
        "bridgeMode": engine.mode,
    })


@app.route("/api/scores", methods=["POST"])
@app.route("/api/leaderboard", methods=["POST"])
def api_save_score():
    body = request.get_json(silent=True) or {}
    raw_name = str(body.get("name", "PLAYER")).strip()
    clean_name = re.sub(r"[^A-Za-z0-9 _\-]", "", raw_name)[:13] or "PLAYER"
    stage = str(body.get("stage", "easy")).lower()
    if stage not in ("easy", "normal", "hard"):
        stage = "easy"
    stage_code = stage[0].upper()  # E, N, or H (fits cleanly within 15-byte MASM name buffer)
    score = max(0, int(body.get("score", 0)))
    packed_name = f"{clean_name}|{stage_code}"[:15]
    res = engine.save_high_score(packed_name, score)
    scores_res = engine.load_high_scores()
    scores = parse_scores_raw(scores_res.get("raw", ""))
    rank = next((s["rank"] for s in scores if s["name"].lower() == clean_name.lower()), None)
    return jsonify({
        "ok": res["eax"] == 1,
        "configured": True,
        "source": "masm32-win32-file",
        "saved": res["eax"] == 1,
        "rank": rank,
        "eax": res["eax"],
        "scores": scores,
    })


def open_browser_when_ready(url: str):
    """Wait until Flask binds port 5000, then open the default Windows browser."""
    for _ in range(40):
        try:
            with socket.create_connection(("127.0.0.1", 5000), timeout=0.25):
                break
        except OSError:
            time.sleep(0.15)
    try:
        subprocess.Popen(["cmd", "/c", "start", "", url], shell=False)
        return
    except Exception:
        pass
    try:
        if hasattr(os, "startfile"):
            os.startfile(url)
            return
    except Exception:
        pass
    webbrowser.open(url)


if __name__ == "__main__":
    url = "http://127.0.0.1:5000"
    print("============================================================")
    print("  COAL Lab - Full-Stack x86 MASM32 Pac-Man Server")
    print(f"  Engine Bridge: {engine.mode}")
    print(f"  Open in browser: {url}")
    print("============================================================")
    if "--open" in sys.argv:
        threading.Thread(target=open_browser_when_ready, args=(url,), daemon=True).start()
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)
