/*
 * bridge32.c — Thin 32-bit C Stdio Bridge for pacman_engine.dll
 *
 * Purpose:
 *   Windows prevents a 64-bit Python process from loading a 32-bit MASM DLL
 *   directly (WinError 193). When server.py detects 64-bit Python, it spawns
 *   this tiny 32-bit process, which loads pacman_engine.dll via LoadLibraryA
 *   and forwards commands strictly to the MASM32 stdcall exports.
 *   ZERO game logic lives here — 100% runs inside pacman_engine.dll.
 */
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef int (__stdcall *FnLoadLevel)(int levelNum);
typedef int (__stdcall *FnMovePacman)(int dir);
typedef int (__stdcall *FnUpdateGhosts)(void);
typedef int (__stdcall *FnGetGameState)(unsigned char *gridBuf, int *statsBuf);
typedef int (__stdcall *FnSaveHighScore)(const char *name, int score);
typedef int (__stdcall *FnLoadHighScores)(char *outBuf, int maxBytes);
typedef int (__stdcall *FnGetSortedLeaderboard)(char *outBuf, int maxBytes);

static void print_state_json(FnGetGameState pGetState, int retCode, const char *actionName) {
    unsigned char grid[400];
    int stats[28];
    int status = pGetState(grid, stats);

    printf("{\"ok\":true,\"action\":\"%s\",\"eax\":%d,\"gameStatus\":%d,",
           actionName, retCode, status);
    printf("\"pacRow\":%d,\"pacCol\":%d,\"pacDir\":%d,", stats[0], stats[1], stats[2]);
    printf("\"score\":%d,\"lives\":%d,\"level\":%d,", stats[3], stats[4], stats[5]);
    printf("\"pelletsLeft\":%d,\"powerTimer\":%d,", stats[6], stats[7]);
    printf("\"lastTileByte\":%d,\"lastMoveCode\":%d,\"tick\":%d,", stats[9], stats[10], stats[11]);

    printf("\"ghosts\":[");
    for (int i = 0; i < 4; i++) {
        printf("{\"id\":%d,\"row\":%d,\"col\":%d,\"dir\":%d,\"state\":%d}%s",
               i, stats[12 + i], stats[16 + i], stats[20 + i], stats[24 + i],
               (i < 3) ? "," : "");
    }
    printf("],\"grid\":[");
    for (int i = 0; i < 400; i++) {
        printf("%u%s", (unsigned int)grid[i], (i < 399) ? "," : "");
    }
    printf("]}\n");
    fflush(stdout);
}

int main(void) {
    HMODULE hDll = LoadLibraryA("pacman_engine.dll");
    if (!hDll) {
        fprintf(stderr, "ERROR: Failed to load pacman_engine.dll (err=%lu)\n", GetLastError());
        return 1;
    }

    FnLoadLevel      pLoadLevel      = (FnLoadLevel)GetProcAddress(hDll, "LoadLevel");
    FnMovePacman     pMovePacman     = (FnMovePacman)GetProcAddress(hDll, "MovePacman");
    FnUpdateGhosts   pUpdateGhosts   = (FnUpdateGhosts)GetProcAddress(hDll, "UpdateGhosts");
    FnGetGameState   pGetGameState   = (FnGetGameState)GetProcAddress(hDll, "GetGameState");
    FnSaveHighScore        pSaveHighScore        = (FnSaveHighScore)GetProcAddress(hDll, "SaveHighScore");
    FnLoadHighScores       pLoadHighScores       = (FnLoadHighScores)GetProcAddress(hDll, "LoadHighScores");
    FnGetSortedLeaderboard pGetSortedLeaderboard = (FnGetSortedLeaderboard)GetProcAddress(hDll, "GetSortedLeaderboard");

    if (!pLoadLevel || !pMovePacman || !pUpdateGhosts ||
        !pGetGameState || !pSaveHighScore || !pLoadHighScores || !pGetSortedLeaderboard) {
        fprintf(stderr, "ERROR: Missing expected stdcall export in pacman_engine.dll\n");
        return 2;
    }

    /* Initialize Level 1 on startup */
    pLoadLevel(1);

    char line[256];
    while (fgets(line, sizeof(line), stdin)) {
        /* Strip trailing newline */
        line[strcspn(line, "\r\n")] = 0;

        if (strncmp(line, "LOAD ", 5) == 0) {
            int lvl = atoi(line + 5);
            int r = pLoadLevel(lvl);
            print_state_json(pGetGameState, r, "LoadLevel");
        } else if (strncmp(line, "MOVE ", 5) == 0) {
            int dir = atoi(line + 5);
            int r = pMovePacman(dir);
            print_state_json(pGetGameState, r, "MovePacman");
        } else if (strcmp(line, "TICK") == 0) {
            int r = pUpdateGhosts();
            print_state_json(pGetGameState, r, "UpdateGhosts");
        } else if (strcmp(line, "STATE") == 0) {
            print_state_json(pGetGameState, 0, "GetGameState");
        } else if (strncmp(line, "SAVE ", 5) == 0) {
            /* Format: SAVE <score> <name> */
            int sc = 0;
            char name[32] = "PLAYER";
            char *p = line + 5;
            sc = atoi(p);
            char *sp = strchr(p, ' ');
            if (sp && *(sp + 1)) {
                strncpy(name, sp + 1, 16);
                name[16] = 0;
            }
            int r = pSaveHighScore(name, sc);
            printf("{\"ok\":true,\"action\":\"SaveHighScore\",\"eax\":%d}\n", r);
            fflush(stdout);
        } else if (strcmp(line, "SCORES") == 0) {
            char buf[2048];
            int count = pGetSortedLeaderboard(buf, sizeof(buf));
            int n = (int)strlen(buf);
            printf("{\"ok\":true,\"action\":\"GetSortedLeaderboard\",\"eax\":%d,\"raw\":\"", count);
            for (int i = 0; i < n; i++) {
                char c = buf[i];
                if (c == '\r') continue;
                if (c == '\n') printf("\\n");
                else if (c == '"' || c == '\\') printf("\\%c", c);
                else putchar(c);
            }
            printf("\"}\n");
            fflush(stdout);
        } else if (strcmp(line, "QUIT") == 0) {
            break;
        } else {
            printf("{\"ok\":false,\"error\":\"unknown command\"}\n");
            fflush(stdout);
        }
    }

    FreeLibrary(hDll);
    return 0;
}
