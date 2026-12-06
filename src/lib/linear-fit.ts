/**
 * Ağırlıklı (isteğe bağlı ridge) en küçük kareler. Fiyat tahmini (price-prediction.ts) ve değer kaybı (depreciation.ts) aynı
 * çözücüyü kullanır; ayrı modülde durması, değer kaybının fiyat tahmini modülünü (ve onun veritabanı bağımlılığını) içe
 * aktarmadan kullanılabilmesi içindir.
 */

function solveLinearSystem(matrix: number[][], vector: number[]): number[] | null {
  const n = vector.length;
  const A = matrix.map((row) => [...row]);
  const b = [...vector];

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivotRow][col])) pivotRow = row;
    }
    if (Math.abs(A[pivotRow][col]) < 1e-9) return null;
    [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
    [b[col], b[pivotRow]] = [b[pivotRow], b[col]];

    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / A[col][col];
      for (let k = col; k < n; k++) A[row][k] -= factor * A[col][k];
      b[row] -= factor * b[col];
    }
  }

  const x = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < n; k++) sum -= A[row][k] * x[k];
    x[row] = sum / A[row][row];
  }
  return x;
}

export function fitLinear(
  X: number[][],
  y: number[],
  ridge = 0,
  /** Satır ağırlıkları (yoksa hepsi 1). Arşiv ilanları aktiflerden daha az etki etsin diye kullanılır. */
  weights?: number[]
): { coeffs: number[]; r2: number } | null {
  const n = y.length;
  if (n === 0) return null;
  const k = X[0].length;
  if (n < k) return null;

  const XtX = Array.from({ length: k }, () => new Array(k).fill(0));
  const Xty = new Array(k).fill(0);
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1;
    for (let a = 0; a < k; a++) {
      Xty[a] += w * X[i][a] * y[i];
      for (let b = 0; b < k; b++) XtX[a][b] += w * X[i][a] * X[i][b];
    }
  }

  if (ridge > 0) {
    for (let a = 1; a < k; a++) XtX[a][a] += ridge;
  }

  const beta = solveLinearSystem(XtX, Xty);
  if (!beta) return null;

  let wSum = 0;
  let wy = 0;
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1;
    wSum += w;
    wy += w * y[i];
  }
  const mean = wSum > 0 ? wy / wSum : 0;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1;
    let pred = 0;
    for (let a = 0; a < k; a++) pred += beta[a] * X[i][a];
    ssRes += w * (y[i] - pred) ** 2;
    ssTot += w * (y[i] - mean) ** 2;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  return { coeffs: beta, r2 };
}
