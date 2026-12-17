; =============================================================================
; macros.inc — Reusable 32-bit MASM Macros for Pac-Man Game Engine
; Project: Pac-Man Arcade Game (COAL Lab CCP — NASTP Institute of IT)
; Group: Ali Mustafa (F2025CS022), M Talha Zubair (F2025CS024),
;        Umer Aqeel (F2025CS010), Sooman Khan (F2025CS049), Bareeha (F2025CS007)
; =============================================================================

; -----------------------------------------------------------------------------
; CELL_INDEX: Converts 2D coordinates (row, col) into a 1D byte offset
;   Formula: EAX = row * width + col
;   Inputs : rowVal (reg/mem/imm), colVal (reg/mem/imm), widthImm (imm)
;   Output : EAX = byte offset in mazeGrid
; -----------------------------------------------------------------------------
CELL_INDEX MACRO rowVal, colVal, widthImm
    mov eax, rowVal
    imul eax, widthImm
    add eax, colVal
ENDM

; -----------------------------------------------------------------------------
; IS_IN_BOUNDS: Checks if 0 <= rowVal < maxRows and 0 <= colVal < maxCols
;   Jumps to failLabel if coordinates leave the 20x20 grid.
; -----------------------------------------------------------------------------
IS_IN_BOUNDS MACRO rowVal, colVal, maxRows, maxCols, failLabel
    cmp rowVal, 0
    jl failLabel
    cmp rowVal, maxRows
    jge failLabel
    cmp colVal, 0
    jl failLabel
    cmp colVal, maxCols
    jge failLabel
ENDM

; -----------------------------------------------------------------------------
; SAVE_CALLEE_REGS / RESTORE_CALLEE_REGS:
;   Preserves standard x86 stdcall callee-saved registers (EBX, ESI, EDI)
;   so Python ctypes / C callers never experience register corruption.
; -----------------------------------------------------------------------------
SAVE_CALLEE_REGS MACRO
    push ebx
    push esi
    push edi
ENDM

RESTORE_CALLEE_REGS MACRO
    pop edi
    pop esi
    pop ebx
ENDM
