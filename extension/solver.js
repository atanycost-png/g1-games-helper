/**
 * Sudoku Solver Engine — backtracking sobre uma CÓPIA do grid.
 *
 * Contrato:
 *   - solveSudoku(grid) -> novo grid 9x9 resolvido, ou null se não houver solução.
 *     NUNCA muta o array recebido (o chamador pode reusar o puzzle lido da página).
 *   - validateGrid(grid) -> true se não há conflito em linha/coluna/bloco.
 *
 * Regressão coberta por test/solver.test.js: uma versão anterior criava a cópia
 * ANTES de resolver e devolvia essa cópia — ou seja, devolvia o puzzle com zeros
 * e ainda mutava a entrada (o bug de "detecta o tabuleiro mas não resolve").
 */

function boxIndex(r, c) {
  return Math.floor(r / 3) * 3 + Math.floor(c / 3);
}

// Cada bit representa um dígito já usado na linha, coluna ou bloco.
function sudokuMasks(grid) {
  if (!Array.isArray(grid) || grid.length !== 9) return null;
  const rows = new Uint16Array(9);
  const cols = new Uint16Array(9);
  const boxes = new Uint16Array(9);
  for (let r = 0; r < 9; r++) {
    if (!Array.isArray(grid[r]) || grid[r].length !== 9) return null;
    for (let c = 0; c < 9; c++) {
      const n = grid[r][c];
      if (n === 0) continue;
      if (!Number.isInteger(n) || n < 1 || n > 9) return null;
      const bit = 1 << n;
      const b = boxIndex(r, c);
      if ((rows[r] | cols[c] | boxes[b]) & bit) return null;
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
    }
  }
  return { rows, cols, boxes };
}

function validateGrid(grid) {
  return sudokuMasks(grid) !== null;
}

function solveSudoku(grid) {
  const masks = sudokuMasks(grid);
  if (!masks) return null;
  const { rows, cols, boxes } = masks;
  const g = grid.map(row => row.slice());
  const empty = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (!g[r][c]) empty.push({ r, c, b: boxIndex(r, c) });
    }
  }

  function solve() {
    // Prioriza a casa com menos opções. Zero opções invalida o ramo.
    let best = null, options = 0, min = 10;
    for (const cell of empty) {
      const { r, c, b } = cell;
      if (g[r][c]) continue;
      const bits = 0x3fe & ~(rows[r] | cols[c] | boxes[b]); // bits 1 a 9
      if (!bits) return false;
      let count = 0;
      for (let x = bits; x; x &= x - 1) count++;
      if (count < min) {
        best = cell;
        options = bits;
        min = count;
      }
    }
    if (!best) return true;
    const { r, c, b } = best;
    for (; options; options &= options - 1) {
      const bit = options & -options;
      g[r][c] = Math.log2(bit);
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
      if (solve()) return true;
      rows[r] &= ~bit;
      cols[c] &= ~bit;
      boxes[b] &= ~bit;
      g[r][c] = 0;
    }
    return false;
  }

  return solve() ? g : null;
}

if (typeof window !== 'undefined') {
  window.SudokuSolver = { solveSudoku, validateGrid };
}
