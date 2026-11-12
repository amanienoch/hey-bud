import { describe, it } from 'vitest';
import { formatStrengthBenchmark, runStrengthBenchmark } from './strengthBenchmark';

describe('manual engine strength benchmark', () => {
  it('records the current custom-engine baseline', () => {
    const report = runStrengthBenchmark();
    console.log(`\n[ strength-benchmark ]\n${formatStrengthBenchmark(report)}\n`);
  }, 120000);
});
