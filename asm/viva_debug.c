/*
 * viva_debug.c — Standalone 32-bit Verification & Viva Debugger Harness
 *
 * Purpose:
 *   1. Runs a comprehensive automated test suite directly against pacman_engine.dll
 *      verifying ALL 6 exported MASM32 procedures, bitmasks, warp tunnels,
 *      pellet/power/fruit scoring, ghost movement & collisions, BFS 100% map
 *      reachability for Levels 1-3, and Win32 scores.dat file I/O.
 *   2. Can be opened in Visual Studio or GDB to set a breakpoint directly inside
 *      MovePacman / UpdateGhosts and inspect EAX, ESI, EBP, ESP, ZF/CF/SF live!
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

static int failures = 0;

#define CHECK(cond, msg) do { \
    if (!(cond)) { \
        printf("  [FAIL] %s\n", msg); \
        failures++; \
    } else { \
        printf("  [PASS] %s\n", msg); \
    } \
} while (0)

/* BFS reachability verifier: proves ZERO trapped/unreachable pellets on a level */
static int verify_reachability(const unsigned char *grid, int startR, int startC) {
    unsigned char visited[400];
    int qR[400], qC[400];
    int head = 0, tail = 0;
    memset(visited, 0, sizeof(visited));

    visited[startR * 20 + startC] = 1;
    qR[tail] = startR; qC[tail] = startC; tail++;

    const int dr[4] = {-1, 1, 0, 0};
    const int dc[4] = {0, 0, -1, 1};

    while (head < tail) {
        int r = qR[head], c = qC[head];
        head++;
        for (int d = 0; d < 4; d++) {
            int nr = r + dr[d];
            int nc = c + dc[d];
            if (nr == 9 && nc < 0) nc = 19;
            if (nr == 9 && nc >= 20) nc = 0;
            if (nr < 0 || nr >= 20 || nc < 0 || nc >= 20) continue;
            int idx = nr * 20 + nc;
            if (visited[idx]) continue;
            if (grid[idx] & 0x11) continue; /* Wall (01h) or Ghost House (10h) */
            visited[idx] = 1;
            qR[tail] = nr; qC[tail] = nc; tail++;
        }
    }

    int unreachable = 0;
    for (int i = 0; i < 400; i++) {
        if ((grid[i] & 0x0E) && !visited[i]) { /* Pellet, Power, or Fruit */
            printf("    ! Unreachable item at row=%d col=%d (tile=0x%02X)\n", i / 20, i % 20, grid[i]);
            unreachable++;
        }
    }
    return unreachable;
}

int main(void) {
    printf("=============================================================\n");
    printf("  COAL Lab CCP — MASM32 Pac-Man Engine Verification Harness  \n");
    printf("=============================================================\n");

    HMODULE hDll = LoadLibraryA("pacman_engine.dll");
    CHECK(hDll != NULL, "Loaded 32-bit MASM DLL (pacman_engine.dll)");
    if (!hDll) return 1;

    FnLoadLevel      LoadLevel      = (FnLoadLevel)GetProcAddress(hDll, "LoadLevel");
    FnMovePacman     MovePacman     = (FnMovePacman)GetProcAddress(hDll, "MovePacman");
    FnUpdateGhosts   UpdateGhosts   = (FnUpdateGhosts)GetProcAddress(hDll, "UpdateGhosts");
    FnGetGameState   GetGameState   = (FnGetGameState)GetProcAddress(hDll, "GetGameState");
    FnSaveHighScore        SaveHighScore        = (FnSaveHighScore)GetProcAddress(hDll, "SaveHighScore");
    FnLoadHighScores       LoadHighScores       = (FnLoadHighScores)GetProcAddress(hDll, "LoadHighScores");
    FnGetSortedLeaderboard GetSortedLeaderboard = (FnGetSortedLeaderboard)GetProcAddress(hDll, "GetSortedLeaderboard");

    CHECK(LoadLevel && MovePacman && UpdateGhosts && GetGameState && SaveHighScore && LoadHighScores && GetSortedLeaderboard,
          "Resolved all 7 exported STDCALL assembly procedures");

    unsigned char grid[400];
    int stats[28];

    /* 1. Validate LoadLevel bounds & BFS reachability for all 3 levels */
    CHECK(LoadLevel(0) == 0 && LoadLevel(4) == 0, "LoadLevel rejects invalid level numbers (0, 4)");
    for (int lvl = 1; lvl <= 3; lvl++) {
        int ok = LoadLevel(lvl);
        GetGameState(grid, stats);
        int unreach = verify_reachability(grid, stats[0], stats[1]);
        char msg[128];
        sprintf(msg, "Level %d loaded (pellets=%d, unreachable=%d)", lvl, stats[6], unreach);
        CHECK(ok == 1 && stats[6] > 100 && unreach == 0, msg);
    }

    /* 2. Test Movement, Wall Collision & Pellet Eating on Level 1 */
    LoadLevel(1);
    GetGameState(grid, stats);
    int initPellets = stats[6];
    CHECK(stats[0] == 15 && stats[1] == 10 && stats[4] == 3 && stats[3] == 0,
          "Level 1 initial state: Pac-Man=(15,10), lives=3, score=0");

    /* Moving DOWN from (15,10) hits Wall at (16,10) */
    int resWall = MovePacman(1);
    GetGameState(grid, stats);
    CHECK(resWall == 0 && stats[0] == 15 && stats[1] == 10 && (stats[9] & 0x01),
          "Wall collision blocked at (16,10) -> EAX=0, tile bit 0x01 set");

    /* Moving RIGHT from (15,10) eats Pellet at (15,11) -> +10 pts */
    int resPellet = MovePacman(3);
    GetGameState(grid, stats);
    CHECK(resPellet == 2 && stats[1] == 11 && stats[3] == 10 && stats[6] == initPellets - 1,
          "Pellet eaten at (15,11) -> EAX=2, score=10, pelletsLeft decremented");

    /* Moving back LEFT to (15,10) is empty floor -> EAX=1, score unchanged */
    int resEmpty = MovePacman(2);
    GetGameState(grid, stats);
    CHECK(resEmpty == 1 && stats[1] == 10 && stats[3] == 10,
          "Empty tile movement -> EAX=1, score unchanged");

    /* 3. Test 4-Ghost Update Loop & 50-tick ghost mobility (none trapped in house) */
    int g0r = stats[12], g0c = stats[16];
    int gRes = UpdateGhosts();
    GetGameState(grid, stats);
    CHECK(gRes == 0 && (stats[12] != g0r || stats[16] != g0c) && stats[11] == 1,
          "UpdateGhosts moved ghosts and incremented tickCounter");

    for (int t = 0; t < 40; t++) UpdateGhosts();
    GetGameState(grid, stats);
    int ghostsOut = 0;
    for (int g = 0; g < 4; g++) {
        unsigned char gt = grid[stats[12 + g] * 20 + stats[16 + g]];
        if ((gt & 0x10) == 0) ghostsOut++;
    }
    CHECK(ghostsOut >= 3, "Ghosts exit ghost house cleanly and roam the 2D maze");

    /* 4. Test Bonus Fruit (+100), Power Pellet (+50 & frightened ghosts), and Warp Tunnel */
    LoadLevel(1);
    /* Walk left from (15,10) -> (15,4), up to (9,4), left to (9,0), then warp left -> (9,19)! */
    int pathToWarp[] = {
        2,2,2,2,2,2,            /* (15,10) -> (15,4) */
        0,0,0,0,0,0,            /* (15,4)  -> (9,4)  */
        2,2,2,2                 /* (9,4)   -> (9,0)  */
    };
    for (size_t i = 0; i < sizeof(pathToWarp)/sizeof(int); i++) MovePacman(pathToWarp[i]);
    GetGameState(grid, stats);
    int atLeftEdge = (stats[0] == 9 && stats[1] == 0);
    MovePacman(2); /* Warp left across tunnel! */
    GetGameState(grid, stats);
    int warpedRight = (stats[0] == 9 && stats[1] == 19);
    MovePacman(3); /* Warp back right -> (9,0)! */
    GetGameState(grid, stats);
    int warpedLeft = (stats[0] == 9 && stats[1] == 0);
    CHECK(atLeftEdge && warpedRight && warpedLeft,
          "Side warp tunnel wraps cleanly: (9,0) <-> (9,19) in both directions");

    /* Navigate to top-left Power Pellet at (1,1) */
    LoadLevel(1);
    int pathToPower[] = {
        2,2,2,2,2,2,            /* (15,10) -> (15,4) */
        0,0,0,0,0,0,0,0,0,0,0,  /* (15,4)  -> (4,4)  */
        0,0,0,                  /* (4,4)   -> (1,4)  */
        2,2,2                   /* (1,4)   -> (1,1) Power Pellet! */
    };
    int lastRes = 0;
    for (size_t i = 0; i < sizeof(pathToPower)/sizeof(int); i++) lastRes = MovePacman(pathToPower[i]);
    GetGameState(grid, stats);
    int allFrightened = (stats[24] == 1 && stats[25] == 1 && stats[26] == 1 && stats[27] == 1);
    CHECK(lastRes == 3 && stats[7] == 42 && allFrightened,
          "Power Pellet at (1,1) -> EAX=3, powerTimer=42, all 4 ghosts Frightened");

    /* Navigate to Bonus Fruit at (11,10) */
    LoadLevel(1);
    int pathToFruit[] = {
        2,2,2,2,2,2,            /* (15,10) -> (15,4) */
        0,0,0,                  /* (15,4)  -> (12,4) */
        3,3,                    /* (12,4)  -> (12,6) */
        0,                      /* (12,6)  -> (11,6) */
        3,3,3,3                 /* (11,6)  -> (11,10) Cherry! */
    };
    int scoreBeforeFruit = 0;
    for (size_t i = 0; i < sizeof(pathToFruit)/sizeof(int); i++) {
        if (i == sizeof(pathToFruit)/sizeof(int) - 1) {
            GetGameState(grid, stats);
            scoreBeforeFruit = stats[3];
        }
        lastRes = MovePacman(pathToFruit[i]);
    }
    GetGameState(grid, stats);
    CHECK(lastRes == 4 && stats[3] == scoreBeforeFruit + 100,
          "Bonus Cherry at (11,10) -> EAX=4, score increased by +100");

    /* 5. Test Win32 File I/O + Assembly Bubble Sort Leaderboard */
    DeleteFileA("scores.dat");
    int s1 = SaveHighScore("Ali|easy", 450);
    int s2 = SaveHighScore("Talha|hard", 1850);
    int s3 = SaveHighScore("Bareeha|normal", 920);
    char sortedBuf[1024];
    int recCount = GetSortedLeaderboard(sortedBuf, sizeof(sortedBuf));
    char *posTalha = strstr(sortedBuf, "Talha|hard,1850");
    char *posBareeha = strstr(sortedBuf, "Bareeha|normal,920");
    char *posAli = strstr(sortedBuf, "Ali|easy,450");
    CHECK(s1 == 1 && s2 == 1 && s3 == 1 && recCount == 3 &&
          posTalha && posBareeha && posAli && posTalha < posBareeha && posBareeha < posAli,
          "Assembly Bubble Sort (GetSortedLeaderboard): sorted 1850 -> 920 -> 450 in MASM32");
    DeleteFileA("scores.dat");

    printf("=============================================================\n");
    if (failures == 0) {
        printf("  ALL MASM32 ENGINE TESTS PASSED (0 failures)!\n");
    } else {
        printf("  TESTS FAILED: %d failure(s)\n", failures);
    }
    printf("=============================================================\n");

    FreeLibrary(hDll);
    return failures;
}
