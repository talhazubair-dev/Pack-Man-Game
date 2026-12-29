; =============================================================================
; pacman_engine.asm — Complete 32-bit x86 Assembly (MASM32) Pac-Man Backend
; =============================================================================
; Project : Pac-Man Arcade Game (Full-Stack x86 Assembly Game Engine)
; Course  : COAL Lab CCP — NASTP Institute of Information Technology (Fall 2025)
; Instructor: Lec. Waleed
; Group   : Ali Mustafa (F2025CS022), M Talha Zubair (F2025CS024),
;           Umer Aqeel (F2025CS010), Sooman Khan (F2025CS049), Bareeha (F2025CS007)
;
; Architecture Notes:
;   - 100% of game state, 2D maze storage, wall/item collisions, power-pellet
;     mode, 4-ghost AI, lives, level progression, and high-score file I/O live
;     inside this 32-bit MASM DLL.
;   - Every exported procedure uses STDCALL (callee cleans stack) with explicit
;     LOCAL variables and EBP stack frames so any group member can step through
;     registers, flags, and stack memory cleanly in Visual Studio or GDB.
; =============================================================================

.386
.model flat, stdcall
option casemap:none

INCLUDE macros.inc

; -----------------------------------------------------------------------------
; Win32 File I/O API Prototypes (kernel32.lib)
; -----------------------------------------------------------------------------
CreateFileA    PROTO STDCALL :DWORD, :DWORD, :DWORD, :DWORD, :DWORD, :DWORD, :DWORD
WriteFile      PROTO STDCALL :DWORD, :DWORD, :DWORD, :DWORD, :DWORD
ReadFile       PROTO STDCALL :DWORD, :DWORD, :DWORD, :DWORD, :DWORD
SetFilePointer PROTO STDCALL :DWORD, :DWORD, :DWORD, :DWORD
CloseHandle    PROTO STDCALL :DWORD

; -----------------------------------------------------------------------------
; Exported Game Engine Prototypes
; -----------------------------------------------------------------------------
LoadLevel      PROTO STDCALL :DWORD
MovePacman     PROTO STDCALL :DWORD
UpdateGhosts   PROTO STDCALL
GetGameState   PROTO STDCALL :DWORD, :DWORD
SaveHighScore        PROTO STDCALL :DWORD, :DWORD
LoadHighScores       PROTO STDCALL :DWORD, :DWORD
GetSortedLeaderboard PROTO STDCALL :DWORD, :DWORD

; Internal Helper Prototypes
NextRand            PROTO STDCALL
ResetPositions      PROTO STDCALL
CheckGhostCollision PROTO STDCALL
IsGhostTileBlocked  PROTO STDCALL :DWORD, :DWORD, :DWORD
SortLeaderboard     PROTO STDCALL :DWORD

; -----------------------------------------------------------------------------
; Constants & Bitmasks
; -----------------------------------------------------------------------------
GRID_ROWS        EQU 20
GRID_COLS        EQU 20
GRID_SIZE        EQU 400
NUM_GHOSTS       EQU 4
MAX_LEVELS       EQU 3
WARP_ROW         EQU 9

PAC_SPAWN_ROW    EQU 15
PAC_SPAWN_COL    EQU 10

; Bit-packed tile flags (1 byte per cell in mazeGrid)
TILE_EMPTY       EQU 00h
TILE_WALL        EQU 01h   ; Bit 0: Solid wall (blocks Pac-Man & ghosts)
TILE_PELLET      EQU 02h   ; Bit 1: Regular pellet (+10 pts)
TILE_POWER       EQU 04h   ; Bit 2: Power pellet (+50 pts, frightens ghosts)
TILE_FRUIT       EQU 08h   ; Bit 3: Bonus cherry/fruit (+100 pts)
TILE_HOUSE       EQU 10h   ; Bit 4: Ghost house (Pac-Man blocked, ghosts spawn)

; Movement directions
DIR_UP           EQU 0
DIR_DOWN         EQU 1
DIR_LEFT         EQU 2
DIR_RIGHT        EQU 3

; Game status codes
STATUS_PLAYING     EQU 0
STATUS_LEVEL_CLEAR EQU 1
STATUS_GAMEOVER    EQU 2
STATUS_VICTORY     EQU 3

; Ghost modes
GHOST_NORMAL       EQU 0
GHOST_FRIGHTENED   EQU 1

; MovePacman return codes
MOVE_WALL          EQU 0
MOVE_OK            EQU 1
MOVE_PELLET        EQU 2
MOVE_POWER         EQU 3
MOVE_FRUIT         EQU 4
MOVE_LEVEL_CLEAR   EQU 5
MOVE_ATE_GHOST     EQU 6
MOVE_LOST_LIFE     EQU 7

; Win32 File I/O constants
GENERIC_WRITE         EQU 40000000h
GENERIC_READ          EQU 80000000h
FILE_SHARE_READ       EQU 00000001h
OPEN_EXISTING         EQU 3
OPEN_ALWAYS           EQU 4
FILE_ATTRIBUTE_NORMAL EQU 00000080h
FILE_END              EQU 2
INVALID_HANDLE_VALUE  EQU -1

; =============================================================================
; DATA SEGMENT (.data) — Static Game State & 2D Level Maps
; =============================================================================
.data

; Active 20x20 bit-packed maze board (400 bytes)
mazeGrid      BYTE GRID_SIZE DUP(0)

; Parallel arrays for the 4 ghosts: Blinky(0), Pinky(1), Inky(2), Clyde(3)
ghostRow      BYTE 8, 8, 9, 9
ghostCol      BYTE 9, 10, 9, 10
ghostDir      BYTE DIR_UP, DIR_UP, DIR_UP, DIR_UP
ghostState    BYTE 0, 0, 0, 0

; Default ghost spawn coordinates
ghostSpawnRow BYTE 7, 8, 8, 9
ghostSpawnCol BYTE 9, 9, 10, 10

; Direction delta tables indexed by direction (0=U, 1=D, 2=L, 3=R)
dRow          SDWORD -1, 1, 0, 0
dCol          SDWORD  0, 0, -1, 1
oppositeDir   BYTE DIR_DOWN, DIR_UP, DIR_RIGHT, DIR_LEFT

; Core Pac-Man & game counters
pacRow        DWORD PAC_SPAWN_ROW
pacCol        DWORD PAC_SPAWN_COL
pacDir        DWORD DIR_RIGHT
score         DWORD 0
lives         DWORD 3
currentLevel  DWORD 1
pelletsLeft   DWORD 0
powerTimer    DWORD 0
ghostCombo    DWORD 0          ; Tracks ghosts eaten in current Power Mode (0..3)
gameStatus    DWORD STATUS_PLAYING

; Stage Clear Bonus lookup table (Easy=+300, Normal=+600, Hard=+1000)
stageClearBonus DWORD 300, 600, 1000

; Live telemetry variables exposed to the UI hardware monitor
lastTileByte  DWORD 0
lastMoveCode  DWORD 0
tickCounter   DWORD 0
randSeed      DWORD 2463534242

; File I/O & Leaderboard Sorting arrays (COAL Labs 7, 8, 10, 11, 12)
MAX_LB_RECORDS EQU 32
LB_NAME_STRIDE EQU 16

scoresFile    BYTE "scores.dat", 0
fileBuffer    BYTE 128 DUP(0)
rawScoreBuf   BYTE 1024 DUP(0)
lbScores      DWORD MAX_LB_RECORDS DUP(0)
lbNames       BYTE (MAX_LB_RECORDS * LB_NAME_STRIDE) DUP(0)
lbCount       DWORD 0
bytesDone     DWORD 0

; -----------------------------------------------------------------------------
; Preset 20x20 Maze Layouts for Levels 1, 2, and 3 (3 x 400 = 1,200 bytes)
; Legend: 1=Wall, 2=Pellet, 4=Power Pellet, 8=Bonus Fruit, 16=Ghost House, 0=Empty
; Row 9 has side warp tunnels at col 0 and col 19.
; -----------------------------------------------------------------------------
levelMaps LABEL BYTE

; === LEVEL 1: Classic Arcade Layout ===
BYTE 1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1
BYTE 1,4,2,2,2,2,2,2,2,1,1,2,2,2,2,2,2,2,4,1
BYTE 1,2,1,1,2,1,1,1,2,1,1,2,1,1,1,2,1,1,2,1
BYTE 1,2,1,1,2,1,1,1,2,1,1,2,1,1,1,2,1,1,2,1
BYTE 1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,1
BYTE 1,2,1,1,2,1,2,1,1,1,1,1,1,2,1,2,1,1,2,1
BYTE 1,2,2,2,2,1,2,2,2,1,1,2,2,2,1,2,2,2,2,1
BYTE 1,1,1,1,2,1,0,0,0,0,0,0,0,0,1,2,1,1,1,1
BYTE 1,1,1,1,2,1,0,0,1,16,16,1,0,0,1,2,1,1,1,1
BYTE 0,0,0,0,2,0,0,0,1,16,16,1,0,0,0,2,0,0,0,0
BYTE 1,1,1,1,2,1,0,0,1,1,1,1,0,0,1,2,1,1,1,1
BYTE 1,1,1,1,2,1,0,0,0,0,8,0,0,0,1,2,1,1,1,1
BYTE 1,2,2,2,2,2,2,1,1,1,1,1,1,2,2,2,2,2,2,1
BYTE 1,2,1,1,2,1,2,2,2,1,1,2,2,2,1,2,1,1,2,1
BYTE 1,2,2,1,2,1,1,1,2,1,1,2,1,1,1,2,1,2,2,1
BYTE 1,1,2,1,2,2,2,2,2,0,0,2,2,2,2,2,1,2,1,1
BYTE 1,2,2,2,2,1,2,1,1,1,1,1,1,2,1,2,2,2,2,1
BYTE 1,2,1,1,1,1,2,2,2,1,1,2,2,2,1,1,1,1,2,1
BYTE 1,4,2,2,2,2,2,1,2,2,2,2,1,2,2,2,2,2,4,1
BYTE 1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1

; === LEVEL 2: Twin Chambers (Tighter Cross-Corridors) ===
BYTE 1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1
BYTE 1,4,2,2,2,1,2,2,2,2,2,2,2,2,1,2,2,2,4,1
BYTE 1,2,1,1,2,1,2,1,1,1,1,1,1,2,1,2,1,1,2,1
BYTE 1,2,2,2,2,2,2,2,2,1,1,2,2,2,2,2,2,2,2,1
BYTE 1,1,1,2,1,1,1,1,2,1,1,2,1,1,1,1,2,1,1,1
BYTE 1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,1
BYTE 1,2,1,1,1,2,1,1,1,0,0,1,1,1,2,1,1,1,2,1
BYTE 1,2,2,2,2,2,0,0,0,0,0,0,0,0,2,2,2,2,2,1
BYTE 1,1,1,1,2,1,0,0,1,16,16,1,0,0,1,2,1,1,1,1
BYTE 0,0,0,0,2,0,0,0,1,16,16,1,0,0,0,2,0,0,0,0
BYTE 1,1,1,1,2,1,0,0,1,1,1,1,0,0,1,2,1,1,1,1
BYTE 1,2,2,2,2,1,0,0,0,0,8,0,0,0,1,2,2,2,2,1
BYTE 1,2,1,1,2,2,2,1,1,0,0,1,1,2,2,2,1,1,2,1
BYTE 1,2,1,2,2,1,2,2,2,2,2,2,2,2,1,2,2,1,2,1
BYTE 1,2,1,2,1,1,1,2,1,1,1,1,2,1,1,1,2,1,2,1
BYTE 1,2,2,2,2,2,2,2,2,0,0,2,2,2,2,2,2,2,2,1
BYTE 1,1,2,1,1,1,2,1,1,1,1,1,1,2,1,1,1,2,1,1
BYTE 1,2,2,2,2,1,2,2,2,1,1,2,2,2,1,2,2,2,2,1
BYTE 1,4,2,2,2,2,2,1,2,2,2,2,1,2,2,2,2,2,4,1
BYTE 1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1

; === LEVEL 3: Grand Labyrinth (High Speed & Smart Chase) ===
BYTE 1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1
BYTE 1,4,2,2,2,2,1,2,2,2,2,2,2,1,2,2,2,2,4,1
BYTE 1,2,1,1,1,2,1,2,1,1,1,1,2,1,2,1,1,1,2,1
BYTE 1,2,1,2,2,2,2,2,2,1,1,2,2,2,2,2,2,1,2,1
BYTE 1,2,1,2,1,1,1,1,2,1,1,2,1,1,1,1,2,1,2,1
BYTE 1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,1
BYTE 1,1,1,2,1,2,1,1,1,0,0,1,1,1,2,1,2,1,1,1
BYTE 1,2,2,2,1,2,0,0,0,0,0,0,0,0,2,1,2,2,2,1
BYTE 1,2,1,1,1,1,0,0,1,16,16,1,0,0,1,1,1,1,2,1
BYTE 0,0,0,0,2,0,0,0,1,16,16,1,0,0,0,2,0,0,0,0
BYTE 1,2,1,1,1,1,0,0,1,1,1,1,0,0,1,1,1,1,2,1
BYTE 1,2,2,2,2,2,0,0,0,0,8,0,0,0,2,2,2,2,2,1
BYTE 1,2,1,1,2,1,1,1,2,1,1,2,1,1,1,2,1,1,2,1
BYTE 1,2,2,1,2,2,2,2,2,2,2,2,2,2,2,2,1,2,2,1
BYTE 1,1,2,1,1,1,2,1,1,1,1,1,1,2,1,1,1,2,1,1
BYTE 1,2,2,2,2,2,2,2,2,0,0,2,2,2,2,2,2,2,2,1
BYTE 1,2,1,1,1,2,1,1,2,1,1,2,1,1,2,1,1,1,2,1
BYTE 1,2,1,2,2,2,2,2,2,1,1,2,2,2,2,2,2,1,2,1
BYTE 1,4,2,2,1,1,1,2,2,2,2,2,2,1,1,1,2,2,4,1
BYTE 1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1

; =============================================================================
; CODE SEGMENT (.code) — Core Game Engine Procedures
; =============================================================================
.code

; -----------------------------------------------------------------------------
; DllMain: Standard Windows DLL entry point (returns TRUE = 1)
; -----------------------------------------------------------------------------
DllMain PROC STDCALL hInstDLL:DWORD, fdwReason:DWORD, lpvReserved:DWORD
    mov eax, 1
    ret
DllMain ENDP

; -----------------------------------------------------------------------------
; NextRand: Linear Congruential PRNG for ghost junction decisions
;   Formula: seed = seed * 1103515245 + 12345
;   Returns: EAX = pseudo-random integer in [0..32767]
; -----------------------------------------------------------------------------
NextRand PROC STDCALL
    mov eax, randSeed
    imul eax, 1103515245
    add eax, 12345
    mov randSeed, eax
    shr eax, 16
    and eax, 7FFFh
    ret
NextRand ENDP

; -----------------------------------------------------------------------------
; ResetPositions: Places Pac-Man and all 4 ghosts back at their spawn tiles
; -----------------------------------------------------------------------------
ResetPositions PROC STDCALL
    SAVE_CALLEE_REGS

    mov pacRow, PAC_SPAWN_ROW
    mov pacCol, PAC_SPAWN_COL
    mov pacDir, DIR_RIGHT
    mov powerTimer, 0
    mov ghostCombo, 0

    xor ecx, ecx
rp_loop:
    cmp ecx, NUM_GHOSTS
    jge rp_done
    mov al, ghostSpawnRow[ecx]
    mov ghostRow[ecx], al
    mov al, ghostSpawnCol[ecx]
    mov ghostCol[ecx], al
    mov ghostDir[ecx], DIR_UP
    mov ghostState[ecx], GHOST_NORMAL
    inc ecx
    jmp rp_loop

rp_done:
    RESTORE_CALLEE_REGS
    ret
ResetPositions ENDP

; -----------------------------------------------------------------------------
; IsGhostTileBlocked(row, col, allowHouse): Checks if a ghost can enter (row, col)
;   - Always blocked by TILE_WALL (01h).
;   - Blocked by TILE_HOUSE (10h) whenever allowHouse == 0 (ghosts outside the
;     ghost house may NEVER re-enter it, preventing house trapping!).
;   Returns: EAX = 1 if blocked, 0 if walkable
; -----------------------------------------------------------------------------
IsGhostTileBlocked PROC STDCALL tRow:DWORD, tCol:DWORD, allowHouse:DWORD
    SAVE_CALLEE_REGS

    IS_IN_BOUNDS tRow, tCol, GRID_ROWS, GRID_COLS, gtb_blocked
    CELL_INDEX tRow, tCol, GRID_COLS
    lea esi, mazeGrid
    mov al, BYTE PTR [esi + eax]
    test al, TILE_WALL
    jnz gtb_blocked
    cmp allowHouse, 0
    jne gtb_open
    test al, TILE_HOUSE
    jnz gtb_blocked

gtb_open:
    xor eax, eax
    jmp gtb_exit

gtb_blocked:
    mov eax, 1

gtb_exit:
    RESTORE_CALLEE_REGS
    ret
IsGhostTileBlocked ENDP

; -----------------------------------------------------------------------------
; CheckGhostCollision: Checks if Pac-Man overlaps any of the 4 ghosts
;   Handles stacked frightened ghosts cleanly by checking all 4 slots.
;   Returns: EAX = 0 (no hit), 1 (Pac-Man lost life), 2 (Pac-Man ate ghost)
; -----------------------------------------------------------------------------
CheckGhostCollision PROC STDCALL
    LOCAL colResult:DWORD
    SAVE_CALLEE_REGS

    mov colResult, 0
    xor ecx, ecx
cgc_loop:
    cmp ecx, NUM_GHOSTS
    jge cgc_done

    movzx eax, ghostRow[ecx]
    cmp eax, pacRow
    jne cgc_next
    movzx eax, ghostCol[ecx]
    cmp eax, pacCol
    jne cgc_next

    ; Collision detected with ghost ECX! Check frightened vs normal mode.
    cmp ghostState[ecx], GHOST_FRIGHTENED
    je cgc_eat_ghost

    ; Normal ghost hit: Pac-Man loses a life
    dec lives
    cmp lives, 0
    jle cgc_gameover
    INVOKE ResetPositions
    mov eax, 1
    jmp cgc_exit

cgc_gameover:
    mov lives, 0
    mov gameStatus, STATUS_GAMEOVER
    mov eax, 1
    jmp cgc_exit

cgc_eat_ghost:
    ; Classic 1980 Pac-Man combo doubling via SHL (Lab 10 Shift Instruction):
    ; 1st ghost = 200, 2nd = 400, 3rd = 800, 4th = 1600
    push ecx
    mov eax, 200
    mov ecx, ghostCombo
    cmp ecx, 3
    jbe cgc_shift_ok
    mov ecx, 3
cgc_shift_ok:
    shl eax, cl
    add score, eax
    inc ghostCombo
    pop ecx

    mov al, ghostSpawnRow[ecx]
    mov ghostRow[ecx], al
    mov al, ghostSpawnCol[ecx]
    mov ghostCol[ecx], al
    mov ghostDir[ecx], DIR_UP
    mov ghostState[ecx], GHOST_NORMAL
    mov colResult, 2

cgc_next:
    inc ecx
    jmp cgc_loop

cgc_done:
    mov eax, colResult

cgc_exit:
    RESTORE_CALLEE_REGS
    ret
CheckGhostCollision ENDP

; =============================================================================
; EXPORTED PROCEDURE 1: LoadLevel(levelNum)
;   Clears mazeGrid with REP STOSB, copies level map with REP MOVSB, counts
;   total pellets + power pellets, resets positions and timers.
;   Takes in : Stack DWORD levelNum (1..3)
;   Returns  : EAX = 1 (success) or 0 (invalid level)
; =============================================================================
LoadLevel PROC STDCALL levelNum:DWORD
    LOCAL mapOffset:DWORD
    SAVE_CALLEE_REGS

    ; Validate 1 <= levelNum <= MAX_LEVELS
    mov eax, levelNum
    cmp eax, 1
    jl ll_invalid
    cmp eax, MAX_LEVELS
    jg ll_invalid

    mov currentLevel, eax

    ; Carry over score & lives ONLY when advancing from a cleared level;
    ; on fresh start, stage jump, or reset (even on Normal/Hard), reset stats!
    cmp gameStatus, STATUS_LEVEL_CLEAR
    je ll_keep_stats
    mov score, 0
    mov lives, 3
    mov tickCounter, 0

ll_keep_stats:
    ; 1) Clear active mazeGrid using optimized string instruction REP STOSB
    cld
    lea edi, mazeGrid
    xor eax, eax
    mov ecx, GRID_SIZE
    rep stosb

    ; 2) Calculate source map offset: (levelNum - 1) * 400
    mov eax, levelNum
    dec eax
    imul eax, GRID_SIZE
    mov mapOffset, eax

    ; 3) Copy 400 bytes from levelMaps into mazeGrid using REP MOVSB
    lea esi, levelMaps
    add esi, mapOffset
    lea edi, mazeGrid
    mov ecx, GRID_SIZE
    rep movsb

    ; 4) Count total pellets (Bit 1) + power pellets (Bit 2)
    lea esi, mazeGrid
    xor ecx, ecx
    xor ebx, ebx
ll_count_loop:
    cmp ecx, GRID_SIZE
    jge ll_count_done
    mov al, BYTE PTR [esi + ecx]
    test al, (TILE_PELLET OR TILE_POWER)
    jz ll_count_next
    inc ebx
ll_count_next:
    inc ecx
    jmp ll_count_loop

ll_count_done:
    mov pelletsLeft, ebx
    mov gameStatus, STATUS_PLAYING
    mov lastMoveCode, MOVE_OK
    mov lastTileByte, 0

    ; 5) Place Pac-Man and all 4 ghosts at spawn tiles
    INVOKE ResetPositions

    mov eax, 1
    jmp ll_exit

ll_invalid:
    xor eax, eax

ll_exit:
    RESTORE_CALLEE_REGS
    ret
LoadLevel ENDP

; =============================================================================
; EXPORTED PROCEDURE 2: MovePacman(dir)
;   Processes player direction (0=Up, 1=Down, 2=Left, 3=Right), handles warp
;   tunnels, tests bit flags (Wall, Pellet, Power Pellet, Fruit), checks ghost
;   collision, and detects level clear / victory.
;   Takes in : Stack DWORD dir (0..3)
;   Returns  : EAX = MOVE_* status code (0..7)
; =============================================================================
MovePacman PROC STDCALL dir:DWORD
    LOCAL nextRow:DWORD
    LOCAL nextCol:DWORD
    LOCAL moveResult:DWORD
    LOCAL cellOffset:DWORD
    SAVE_CALLEE_REGS

    ; Ignore moves when game is paused/won/over
    cmp gameStatus, STATUS_PLAYING
    jne mp_blocked

    ; Validate direction 0..3
    mov ebx, dir
    cmp ebx, 0
    jl mp_blocked
    cmp ebx, 3
    jg mp_blocked

    ; Compute candidate (nextRow, nextCol) using direction delta tables
    mov eax, pacRow
    add eax, dRow[ebx * 4]
    mov nextRow, eax

    mov eax, pacCol
    add eax, dCol[ebx * 4]
    mov nextCol, eax

    ; Check classic Pac-Man side warp tunnel on Row 9
    cmp nextRow, WARP_ROW
    jne mp_check_bounds
    cmp nextCol, 0
    jge mp_check_right_warp
    mov nextCol, GRID_COLS - 1
    jmp mp_check_bounds

mp_check_right_warp:
    cmp nextCol, GRID_COLS
    jl mp_check_bounds
    mov nextCol, 0

mp_check_bounds:
    IS_IN_BOUNDS nextRow, nextCol, GRID_ROWS, GRID_COLS, mp_blocked

    ; Compute 1D byte index into 2D mazeGrid via CELL_INDEX macro
    CELL_INDEX nextRow, nextCol, GRID_COLS
    mov cellOffset, eax
    lea esi, mazeGrid

    ; Record inspected tile byte for live telemetry / debugger verification
    movzx edx, BYTE PTR [esi + eax]
    mov lastTileByte, edx

    ; CRITICAL INSTRUCTION (Report Section 9.2):
    ; Test Bit 0 (Wall) and Bit 4 (Ghost House) without altering the cell byte
    test BYTE PTR [esi + eax], (TILE_WALL OR TILE_HOUSE)
    jnz mp_blocked

    ; Move is valid! Update Pac-Man coordinates and facing direction
    mov eax, nextRow
    mov pacRow, eax
    mov eax, nextCol
    mov pacCol, eax
    mov pacDir, ebx
    mov moveResult, MOVE_OK

    ; Retrieve tile byte again using cellOffset
    mov eax, cellOffset
    mov bl, BYTE PTR [esi + eax]

    ; --- Check Bit 1: Regular Pellet (+10 pts) ---
    test bl, TILE_PELLET
    jz mp_check_power
    and BYTE PTR [esi + eax], (0FFh XOR TILE_PELLET)
    add score, 10
    dec pelletsLeft
    mov moveResult, MOVE_PELLET
    jmp mp_check_ghost

mp_check_power:
    ; --- Check Bit 2: Power Pellet (+50 pts, frightens all 4 ghosts) ---
    test bl, TILE_POWER
    jz mp_check_fruit
    and BYTE PTR [esi + eax], (0FFh XOR TILE_POWER)
    add score, 50
    dec pelletsLeft

    ; Shorter power duration on higher levels (L1=42, L2=34, L3=26)
    mov edx, 50
    mov ecx, currentLevel
    shl ecx, 3                  ; level * 8
    sub edx, ecx
    mov powerTimer, edx
    mov ghostCombo, 0           ; Reset combo multiplier for new Power Pellet

    ; Mark all 4 ghosts Frightened and reverse their directions
    xor ecx, ecx
mp_frighten_loop:
    cmp ecx, NUM_GHOSTS
    jge mp_power_done
    mov ghostState[ecx], GHOST_FRIGHTENED
    movzx edx, ghostDir[ecx]
    mov dl, oppositeDir[edx]
    mov ghostDir[ecx], dl
    inc ecx
    jmp mp_frighten_loop

mp_power_done:
    mov moveResult, MOVE_POWER
    jmp mp_check_ghost

mp_check_fruit:
    ; --- Check Bit 3: Bonus Cherry/Fruit (+100 pts) ---
    test bl, TILE_FRUIT
    jz mp_check_ghost
    and BYTE PTR [esi + eax], (0FFh XOR TILE_FRUIT)
    add score, 100
    mov moveResult, MOVE_FRUIT

mp_check_ghost:
    ; Check if Pac-Man walked directly onto a ghost tile
    INVOKE CheckGhostCollision
    cmp eax, 2
    jne mp_check_lost
    mov moveResult, MOVE_ATE_GHOST
    jmp mp_check_win

mp_check_lost:
    cmp eax, 1
    jne mp_check_win
    mov moveResult, MOVE_LOST_LIFE
    jmp mp_done

mp_check_win:
    ; Check if all pellets & power pellets on this level are cleared
    cmp pelletsLeft, 0
    jg mp_done

    ; Award Stage Clear Bonus (+300 Easy, +600 Normal, +1000 Hard)
    mov eax, currentLevel
    dec eax
    mov edx, stageClearBonus[eax * 4]
    add score, edx

    mov eax, currentLevel
    cmp eax, MAX_LEVELS
    jge mp_victory
    mov gameStatus, STATUS_LEVEL_CLEAR
    mov moveResult, MOVE_LEVEL_CLEAR
    jmp mp_done

mp_victory:
    mov gameStatus, STATUS_VICTORY
    mov moveResult, MOVE_LEVEL_CLEAR
    jmp mp_done

mp_blocked:
    mov moveResult, MOVE_WALL

mp_done:
    mov eax, moveResult
    mov lastMoveCode, eax
    RESTORE_CALLEE_REGS
    ret
MovePacman ENDP

; =============================================================================
; EXPORTED PROCEDURE 3: UpdateGhosts()
;   Advances game tick, decrements powerTimer, moves all 4 ghosts using wall
;   avoidance + Manhattan chase/flee heuristics, and checks Pac-Man collisions.
;   Takes in : (Uses internal .data arrays)
;   Returns  : EAX = 0 (no hit), 1 (Pac-Man lost life), 2 (Pac-Man ate ghost)
; =============================================================================
UpdateGhosts PROC STDCALL
    LOCAL gIdx:DWORD
    LOCAL curRow:DWORD
    LOCAL curCol:DWORD
    LOCAL curDir:DWORD
    LOCAL revDir:DWORD
    LOCAL bestDir:DWORD
    LOCAL bestScore:SDWORD
    LOCAL candRow:DWORD
    LOCAL candCol:DWORD
    LOCAL candDist:SDWORD
    LOCAL validCount:DWORD
    LOCAL tryDir:DWORD
    LOCAL collisionRes:DWORD
    LOCAL inHouse:DWORD
    LOCAL targetRow:DWORD
    LOCAL targetCol:DWORD
    SAVE_CALLEE_REGS

    mov collisionRes, 0
    cmp gameStatus, STATUS_PLAYING
    jne ug_exit

    inc tickCounter

    ; Handle Power Pellet countdown timer
    cmp powerTimer, 0
    jle ug_move_all
    dec powerTimer
    cmp powerTimer, 0
    jg ug_move_all

    ; Power timer expired — restore all 4 ghosts to Normal mode & reset combo
    mov ghostCombo, 0
    xor ecx, ecx
ug_unfr_loop:
    cmp ecx, NUM_GHOSTS
    jge ug_move_all
    mov ghostState[ecx], GHOST_NORMAL
    inc ecx
    jmp ug_unfr_loop

ug_move_all:
    mov gIdx, 0

ug_ghost_loop:
    mov ecx, gIdx
    cmp ecx, NUM_GHOSTS
    jge ug_after_moves

    ; Authentic arcade rule: Frightened ghosts move at half speed (even ticks)
    cmp ghostState[ecx], GHOST_FRIGHTENED
    jne ug_load_ghost
    mov eax, tickCounter
    test eax, 1
    jnz ug_next_ghost

ug_load_ghost:
    movzx eax, ghostRow[ecx]
    mov curRow, eax
    movzx eax, ghostCol[ecx]
    mov curCol, eax
    movzx eax, ghostDir[ecx]
    mov curDir, eax
    movzx eax, oppositeDir[eax]
    mov revDir, eax

    ; Check if this ghost is currently inside TILE_HOUSE (10h)
    CELL_INDEX curRow, curCol, GRID_COLS
    lea esi, mazeGrid
    movzx edx, BYTE PTR [esi + eax]
    and edx, TILE_HOUSE
    mov inHouse, edx

    ; Target tile: if inside ghost house, head straight for exit (7, 9);
    ; otherwise target Pac-Man's (pacRow, pacCol)
    cmp inHouse, 0
    je ug_target_pac
    mov targetRow, 7
    mov targetCol, 9
    jmp ug_init_scores
ug_target_pac:
    mov eax, pacRow
    mov targetRow, eax
    mov eax, pacCol
    mov targetCol, eax

ug_init_scores:
    ; Initialize best candidate tracker
    mov bestDir, -1
    mov validCount, 0
    cmp inHouse, 0
    jne ug_init_chase           ; Always exit house via shortest path!
    cmp ghostState[ecx], GHOST_FRIGHTENED
    je ug_init_flee
ug_init_chase:
    mov bestScore, 999999       ; Chase / exit mode minimizes distance
    jmp ug_dir_start
ug_init_flee:
    mov bestScore, -999999      ; Flee mode maximizes distance

ug_dir_start:
    mov tryDir, 0

ug_dir_loop:
    mov ebx, tryDir
    cmp ebx, 4
    jge ug_pick_dir

    ; Avoid immediate 180-degree reversal unless trapped or exiting ghost house
    cmp inHouse, 0
    jne ug_calc_cand
    cmp ebx, revDir
    je ug_next_dir

ug_calc_cand:
    ; Compute candidate (candRow, candCol)
    mov eax, curRow
    add eax, dRow[ebx * 4]
    mov candRow, eax
    mov eax, curCol
    add eax, dCol[ebx * 4]
    mov candCol, eax

    ; Wrap around horizontal warp tunnel on Row 9
    cmp candRow, WARP_ROW
    jne ug_check_wall
    cmp candCol, 0
    jge ug_check_rwarp
    mov candCol, GRID_COLS - 1
    jmp ug_check_wall
ug_check_rwarp:
    cmp candCol, GRID_COLS
    jl ug_check_wall
    mov candCol, 0

ug_check_wall:
    INVOKE IsGhostTileBlocked, candRow, candCol, inHouse
    cmp eax, 0
    jne ug_next_dir

    inc validCount

    ; Compute Manhattan distance |candRow - targetRow| + |candCol - targetCol|
    mov eax, candRow
    sub eax, targetRow
    cmp eax, 0
    jge ug_abs_r_ok
    neg eax
ug_abs_r_ok:
    mov edx, candCol
    sub edx, targetCol
    cmp edx, 0
    jge ug_abs_c_ok
    neg edx
ug_abs_c_ok:
    add eax, edx
    mov candDist, eax

    ; Inside ghost house: always move deterministically toward exit (7, 9)
    cmp inHouse, 0
    jne ug_compare_chase

    ; Outside ghost house: apply chase/flee heuristics per stage
    mov ecx, gIdx
    cmp ghostState[ecx], GHOST_FRIGHTENED
    je ug_compare_flee

    ; Add controlled jitter so ghosts never oscillate in Manhattan local minima:
    ;   - Chasing ghosts get tiny tie-break jitter (0..1) so they flank around walls
    ;   - Patrol ghosts (gIdx >= currentLevel on L1/L2) get wider roaming jitter (0..15)
    mov eax, currentLevel
    cmp eax, 3
    jge ug_tiny_jitter
    cmp ecx, eax
    jl ug_tiny_jitter

    ; Patrol ghosts add roaming jitter (0..15)
    INVOKE NextRand
    and eax, 0Fh
    add candDist, eax
    jmp ug_compare_chase

ug_tiny_jitter:
    INVOKE NextRand
    and eax, 01h
    add candDist, eax

ug_compare_chase:
    mov eax, candDist
    cmp eax, bestScore
    jge ug_next_dir
    mov bestScore, eax
    mov bestDir, ebx
    jmp ug_next_dir

ug_compare_flee:
    ; Frightened ghosts maximize distance from Pac-Man + slight jitter
    INVOKE NextRand
    and eax, 03h
    add candDist, eax
    mov eax, candDist
    cmp eax, bestScore
    jle ug_next_dir
    mov bestScore, eax
    mov bestDir, ebx

ug_next_dir:
    inc tryDir
    jmp ug_dir_loop

ug_pick_dir:
    ; If no non-reverse direction was open (dead end), allow reversing
    cmp validCount, 0
    jg ug_apply_move
    mov eax, revDir
    mov bestDir, eax

ug_apply_move:
    mov ebx, bestDir
    cmp ebx, 0
    jl ug_next_ghost

    ; Move ghost gIdx one step in bestDir
    mov eax, curRow
    add eax, dRow[ebx * 4]
    mov candRow, eax
    mov eax, curCol
    add eax, dCol[ebx * 4]
    mov candCol, eax

    ; Apply warp tunnel wrap if on Row 9
    cmp candRow, WARP_ROW
    jne ug_store_pos
    cmp candCol, 0
    jge ug_store_rwarp
    mov candCol, GRID_COLS - 1
    jmp ug_store_pos
ug_store_rwarp:
    cmp candCol, GRID_COLS
    jl ug_store_pos
    mov candCol, 0

ug_store_pos:
    INVOKE IsGhostTileBlocked, candRow, candCol, inHouse
    cmp eax, 0
    jne ug_next_ghost

    mov ecx, gIdx
    mov eax, candRow
    mov ghostRow[ecx], al
    mov eax, candCol
    mov ghostCol[ecx], al
    mov ghostDir[ecx], bl

ug_next_ghost:
    inc gIdx
    jmp ug_ghost_loop

ug_after_moves:
    ; Check collisions after all 4 ghosts moved
    INVOKE CheckGhostCollision
    mov collisionRes, eax

ug_exit:
    mov eax, collisionRes
    RESTORE_CALLEE_REGS
    ret
UpdateGhosts ENDP

; =============================================================================
; EXPORTED PROCEDURE 4: GetGameState(gridBufPtr, statsBufPtr)
;   Copies the 400-byte bit-packed mazeGrid via REP MOVSB and writes a 28-DWORD
;   stats snapshot (Pac-Man, counters, telemetry, and 4 ghosts) into statsBufPtr.
;   Returns  : EAX = gameStatus (0=Playing, 1=LevelClear, 2=GameOver, 3=Victory)
; =============================================================================
GetGameState PROC STDCALL gridBufPtr:DWORD, statsBufPtr:DWORD
    SAVE_CALLEE_REGS

    ; 1) Copy 400-byte mazeGrid to caller buffer via REP MOVSB
    mov edi, gridBufPtr
    cmp edi, 0
    je ggs_stats
    cld
    lea esi, mazeGrid
    mov ecx, GRID_SIZE
    rep movsb

ggs_stats:
    ; 2) Fill 28-DWORD stats array for the bridge/frontend
    mov edi, statsBufPtr
    cmp edi, 0
    je ggs_done

    mov eax, pacRow
    mov DWORD PTR [edi +  0], eax
    mov eax, pacCol
    mov DWORD PTR [edi +  4], eax
    mov eax, pacDir
    mov DWORD PTR [edi +  8], eax
    mov eax, score
    mov DWORD PTR [edi + 12], eax
    mov eax, lives
    mov DWORD PTR [edi + 16], eax
    mov eax, currentLevel
    mov DWORD PTR [edi + 20], eax
    mov eax, pelletsLeft
    mov DWORD PTR [edi + 24], eax
    mov eax, powerTimer
    mov DWORD PTR [edi + 28], eax
    mov eax, gameStatus
    mov DWORD PTR [edi + 32], eax
    mov eax, lastTileByte
    mov DWORD PTR [edi + 36], eax
    mov eax, lastMoveCode
    mov DWORD PTR [edi + 40], eax
    mov eax, tickCounter
    mov DWORD PTR [edi + 44], eax

    ; Pack ghostRow[0..3], ghostCol[0..3], ghostDir[0..3], ghostState[0..3]
    xor ecx, ecx
ggs_ghost_loop:
    cmp ecx, NUM_GHOSTS
    jge ggs_done

    movzx eax, ghostRow[ecx]
    mov DWORD PTR [edi + 48 + ecx * 4], eax
    movzx eax, ghostCol[ecx]
    mov DWORD PTR [edi + 64 + ecx * 4], eax
    movzx eax, ghostDir[ecx]
    mov DWORD PTR [edi + 80 + ecx * 4], eax
    movzx eax, ghostState[ecx]
    mov DWORD PTR [edi + 96 + ecx * 4], eax

    inc ecx
    jmp ggs_ghost_loop

ggs_done:
    mov eax, gameStatus
    RESTORE_CALLEE_REGS
    ret
GetGameState ENDP

; =============================================================================
; EXPORTED PROCEDURE 5: SaveHighScore(namePtr, playerScore)
;   Measures player name length using REPNE SCASB, copies name via REP MOVSB,
;   converts playerScore to ASCII decimal using DIV 10 + stack PUSH/POP, and
;   appends "Name,Score\r\n" to scores.dat using Win32 File I/O APIs.
;   Returns  : EAX = 1 (saved) or 0 (file error)
; =============================================================================
SaveHighScore PROC STDCALL namePtr:DWORD, playerScore:DWORD
    LOCAL nameLen:DWORD
    LOCAL totalLen:DWORD
    LOCAL hFile:DWORD
    LOCAL digitCount:DWORD
    SAVE_CALLEE_REGS

    mov edi, namePtr
    cmp edi, 0
    je shs_fail

    ; 1) Measure string length using optimized string instruction REPNE SCASB
    cld
    xor al, al
    mov ecx, 16                 ; Max 16 characters for player name
    repne scasb
    jne shs_full_len
    mov eax, 15
    sub eax, ecx
    jmp shs_len_ok
shs_full_len:
    mov eax, 16
shs_len_ok:
    cmp eax, 0
    jg shs_copy_name
    ; Default empty name to "PLAYER"
    lea edi, fileBuffer
    mov BYTE PTR [edi+0], 'P'
    mov BYTE PTR [edi+1], 'L'
    mov BYTE PTR [edi+2], 'A'
    mov BYTE PTR [edi+3], 'Y'
    mov BYTE PTR [edi+4], 'E'
    mov BYTE PTR [edi+5], 'R'
    add edi, 6
    jmp shs_comma

shs_copy_name:
    mov nameLen, eax
    mov esi, namePtr
    lea edi, fileBuffer
    mov ecx, nameLen
    rep movsb

shs_comma:
    ; Append ',' separator
    mov BYTE PTR [edi], ','
    inc edi

    ; 2) Convert playerScore (unsigned DWORD) to ASCII using DIV 10 + stack
    mov eax, playerScore
    mov ebx, 10
    mov digitCount, 0
    cmp eax, 0
    jne shs_div_loop
    mov BYTE PTR [edi], '0'
    inc edi
    jmp shs_crlf

shs_div_loop:
    xor edx, edx
    div ebx                     ; EAX = quotient, EDX = remainder (0..9)
    add dl, '0'
    push edx
    inc digitCount
    cmp eax, 0
    jne shs_div_loop

shs_pop_loop:
    pop edx
    mov BYTE PTR [edi], dl
    inc edi
    dec digitCount
    jnz shs_pop_loop

shs_crlf:
    ; Append CRLF newline
    mov BYTE PTR [edi], 13
    inc edi
    mov BYTE PTR [edi], 10
    inc edi

    ; Compute total bytes to write
    lea eax, fileBuffer
    sub edi, eax
    mov totalLen, edi

    ; 3) Open/Create scores.dat via Win32 CreateFileA and seek to EOF
    INVOKE CreateFileA, OFFSET scoresFile, GENERIC_WRITE, FILE_SHARE_READ, \
                        0, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, 0
    cmp eax, INVALID_HANDLE_VALUE
    je shs_fail
    mov hFile, eax

    INVOKE SetFilePointer, hFile, 0, 0, FILE_END
    INVOKE WriteFile, hFile, OFFSET fileBuffer, totalLen, OFFSET bytesDone, 0
    push eax
    INVOKE CloseHandle, hFile
    pop eax
    cmp eax, 0
    je shs_fail

    mov eax, 1
    jmp shs_exit

shs_fail:
    xor eax, eax

shs_exit:
    RESTORE_CALLEE_REGS
    ret
SaveHighScore ENDP

; =============================================================================
; EXPORTED PROCEDURE 6: LoadHighScores(outBufPtr, maxBytes)
;   Reads saved leaderboard records from scores.dat using Win32 ReadFile and
;   null-terminates the output buffer.
;   Returns  : EAX = number of bytes read (0 if no file or error)
; =============================================================================
LoadHighScores PROC STDCALL outBufPtr:DWORD, maxBytes:DWORD
    LOCAL hFile:DWORD
    LOCAL toRead:DWORD
    SAVE_CALLEE_REGS

    mov edi, outBufPtr
    cmp edi, 0
    je lhs_empty
    mov eax, maxBytes
    cmp eax, 2
    jl lhs_empty
    dec eax                     ; Reserve 1 byte for null terminator
    mov toRead, eax

    INVOKE CreateFileA, OFFSET scoresFile, GENERIC_READ, FILE_SHARE_READ, \
                        0, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, 0
    cmp eax, INVALID_HANDLE_VALUE
    je lhs_empty
    mov hFile, eax

    mov bytesDone, 0
    INVOKE ReadFile, hFile, outBufPtr, toRead, OFFSET bytesDone, 0
    push eax
    INVOKE CloseHandle, hFile
    pop eax
    cmp eax, 0
    je lhs_empty

    ; Null-terminate caller buffer
    mov eax, bytesDone
    mov edi, outBufPtr
    mov BYTE PTR [edi + eax], 0
    jmp lhs_exit

lhs_empty:
    mov edi, outBufPtr
    cmp edi, 0
    je lhs_zero
    mov BYTE PTR [edi], 0
lhs_zero:
    xor eax, eax

lhs_exit:
    RESTORE_CALLEE_REGS
    ret
LoadHighScores ENDP

; =============================================================================
; INTERNAL PROCEDURE: SortLeaderboard(recordCount)
;   COAL Lab Concepts Demonstrated:
;     - Nested loops & conditional jumps (Bubble Sort, descending by score)
;     - 2D/Strided array indexing (lbNames[j * 16]) and DWORD array (lbScores[j])
;     - Stack local buffer (LOCAL tempName[16]:BYTE) + REP MOVSB string swap
;     - XCHG instruction to swap DWORD scores in place
; =============================================================================
SortLeaderboard PROC STDCALL recordCount:DWORD
    LOCAL i:DWORD
    LOCAL j:DWORD
    LOCAL limit:DWORD
    LOCAL tempName[16]:BYTE
    SAVE_CALLEE_REGS

    mov eax, recordCount
    cmp eax, 2
    jl sl_done                  ; 0 or 1 record is already sorted

    mov i, 0
sl_outer:
    mov eax, recordCount
    dec eax
    cmp i, eax
    jge sl_done

    ; Inner loop limit = recordCount - 1 - i
    sub eax, i
    mov limit, eax
    mov j, 0

sl_inner:
    mov ecx, j
    cmp ecx, limit
    jge sl_next_outer

    ; Compare lbScores[j] with lbScores[j + 1] (descending order!)
    mov eax, lbScores[ecx * 4]
    mov edx, lbScores[ecx * 4 + 4]
    cmp eax, edx
    jge sl_next_inner           ; Already in descending order

    ; 1) Swap DWORD scores using XCHG
    xchg eax, edx
    mov lbScores[ecx * 4], eax
    mov lbScores[ecx * 4 + 4], edx

    ; 2) Swap 16-byte player names via stack LOCAL tempName + REP MOVSB
    cld
    mov eax, ecx
    shl eax, 4                  ; offsetA = j * 16
    lea esi, lbNames
    add esi, eax                ; ESI = &lbNames[j]
    lea edi, tempName           ; EDI = &tempName (on stack)
    push ecx
    mov ecx, LB_NAME_STRIDE
    rep movsb                   ; tempName = lbNames[j]

    pop ecx
    mov eax, ecx
    shl eax, 4
    lea edi, lbNames
    add edi, eax                ; EDI = &lbNames[j]
    lea esi, [edi + LB_NAME_STRIDE] ; ESI = &lbNames[j + 1]
    push ecx
    mov ecx, LB_NAME_STRIDE
    rep movsb                   ; lbNames[j] = lbNames[j + 1]

    pop ecx
    mov eax, ecx
    inc eax
    shl eax, 4
    lea edi, lbNames
    add edi, eax                ; EDI = &lbNames[j + 1]
    lea esi, tempName           ; ESI = &tempName
    push ecx
    mov ecx, LB_NAME_STRIDE
    rep movsb                   ; lbNames[j + 1] = tempName
    pop ecx

sl_next_inner:
    inc j
    jmp sl_inner

sl_next_outer:
    inc i
    jmp sl_outer

sl_done:
    RESTORE_CALLEE_REGS
    ret
SortLeaderboard ENDP

; =============================================================================
; EXPORTED PROCEDURE 7: GetSortedLeaderboard(outBufPtr, maxBytes)
;   Reads scores.dat via Win32 File I/O, parses each "Name,Score" line using
;   IMUL 10 ASCII-to-integer arithmetic, sorts records descending with
;   SortLeaderboard (Assembly Bubble Sort), and formats sorted "Name,Score\n"
;   output into outBufPtr using DIV 10 + stack PUSH/POP.
;   Returns  : EAX = number of sorted leaderboard records
; =============================================================================
GetSortedLeaderboard PROC STDCALL outBufPtr:DWORD, maxBytes:DWORD
    LOCAL rawLen:DWORD
    LOCAL recIdx:DWORD
    LOCAL digitCount:DWORD
    LOCAL outEnd:DWORD
    SAVE_CALLEE_REGS

    mov edi, outBufPtr
    cmp edi, 0
    je gsl_zero
    mov eax, maxBytes
    cmp eax, 2
    jl gsl_zero
    mov BYTE PTR [edi], 0

    ; 1) Read raw scores.dat into rawScoreBuf
    INVOKE LoadHighScores, OFFSET rawScoreBuf, SIZEOF rawScoreBuf
    cmp eax, 0
    jle gsl_zero
    mov rawLen, eax

    ; 2) Parse "Name,Score\r\n" lines into lbNames[] and lbScores[]
    lea esi, rawScoreBuf
    mov recIdx, 0

gsl_parse_line:
    mov eax, recIdx
    cmp eax, MAX_LB_RECORDS
    jge gsl_do_sort
    mov al, BYTE PTR [esi]
    cmp al, 0
    je gsl_do_sort

    ; Skip leading CR/LF
    cmp al, 13
    je gsl_skip_nl
    cmp al, 10
    je gsl_skip_nl

    ; Zero-clear lbNames[recIdx] (16 bytes) via REP STOSB
    mov eax, recIdx
    shl eax, 4
    lea edi, lbNames
    add edi, eax
    push edi
    xor eax, eax
    mov ecx, LB_NAME_STRIDE
    cld
    rep stosb
    pop edi

    ; Copy up to 15 name chars until ',' or newline or NUL
    xor ecx, ecx
gsl_copy_name:
    mov al, BYTE PTR [esi]
    cmp al, 0
    je gsl_do_sort
    cmp al, ','
    je gsl_got_comma
    cmp al, 13
    je gsl_skip_nl
    cmp al, 10
    je gsl_skip_nl
    cmp ecx, 15
    jge gsl_skip_extra_name
    mov BYTE PTR [edi + ecx], al
    inc ecx
gsl_skip_extra_name:
    inc esi
    jmp gsl_copy_name

gsl_got_comma:
    inc esi                     ; Skip ','
    ; Parse ASCII decimal integer score via IMUL 10
    xor eax, eax
gsl_parse_num:
    movzx edx, BYTE PTR [esi]
    cmp dl, '0'
    jl gsl_num_done
    cmp dl, '9'
    jg gsl_num_done
    sub dl, '0'
    imul eax, 10
    add eax, edx
    inc esi
    jmp gsl_parse_num

gsl_num_done:
    mov ecx, recIdx
    mov lbScores[ecx * 4], eax
    inc recIdx

    ; Advance to end of line
gsl_to_eol:
    mov al, BYTE PTR [esi]
    cmp al, 0
    je gsl_do_sort
    inc esi
    cmp al, 10
    jne gsl_to_eol
    jmp gsl_parse_line

gsl_skip_nl:
    inc esi
    jmp gsl_parse_line

gsl_do_sort:
    mov eax, recIdx
    mov lbCount, eax
    cmp eax, 0
    jle gsl_zero

    ; 3) Sort lbScores[] and lbNames[] descending using Assembly Bubble Sort!
    INVOKE SortLeaderboard, lbCount

    ; 4) Write sorted "Name,Score\n" records into caller's outBufPtr
    mov edi, outBufPtr
    mov eax, outBufPtr
    add eax, maxBytes
    sub eax, 32                 ; Safety margin for one record + NUL
    mov outEnd, eax

    xor ecx, ecx
gsl_write_loop:
    cmp ecx, lbCount
    jge gsl_write_done
    cmp edi, outEnd
    jge gsl_write_done

    ; Copy name from lbNames[ecx * 16] until NUL
    mov eax, ecx
    shl eax, 4
    lea esi, lbNames
    add esi, eax
gsl_w_name:
    mov al, BYTE PTR [esi]
    cmp al, 0
    je gsl_w_comma
    mov BYTE PTR [edi], al
    inc esi
    inc edi
    jmp gsl_w_name

gsl_w_comma:
    mov BYTE PTR [edi], ','
    inc edi

    ; Convert DWORD lbScores[ecx] to ASCII via DIV 10 + stack PUSH/POP
    push ecx
    mov eax, lbScores[ecx * 4]
    mov ebx, 10
    mov digitCount, 0
    cmp eax, 0
    jne gsl_div
    mov BYTE PTR [edi], '0'
    inc edi
    jmp gsl_w_nl

gsl_div:
    xor edx, edx
    div ebx
    add dl, '0'
    push edx
    inc digitCount
    cmp eax, 0
    jne gsl_div

gsl_pop:
    pop edx
    mov BYTE PTR [edi], dl
    inc edi
    dec digitCount
    jnz gsl_pop

gsl_w_nl:
    mov BYTE PTR [edi], 10      ; '\n'
    inc edi
    pop ecx
    inc ecx
    jmp gsl_write_loop

gsl_write_done:
    mov BYTE PTR [edi], 0
    mov eax, lbCount
    jmp gsl_exit

gsl_zero:
    xor eax, eax

gsl_exit:
    RESTORE_CALLEE_REGS
    ret
GetSortedLeaderboard ENDP

END DllMain
