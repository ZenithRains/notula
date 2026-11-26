import type { ScoreIR } from '../ir/types.js';
import { layoutScoreMultiSystem } from './systems.js';
import type { LayoutOptions, LayoutTree } from './types.js';

export function layoutScore(ir: ScoreIR, options: LayoutOptions = {}): LayoutTree {
  return layoutScoreMultiSystem(ir, options);
}
