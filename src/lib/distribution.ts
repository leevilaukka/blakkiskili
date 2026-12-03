export interface Distribution {
  average: number;
  median: number;
  sampleSize: number;
}

export function distribution(values: readonly number[]): Distribution {
  if (values.length === 0) return { average: 0, median: 0, sampleSize: 0 };

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return {
    average: values.reduce((sum, value) => sum + value, 0) / values.length,
    median,
    sampleSize: values.length,
  };
}