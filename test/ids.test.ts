import { describe, expect, it } from 'vitest';
import { newFileId, newId } from '../src/core/types.ts';

describe('ids', () => {
  // Files of all projects lie side by side in one folder, and the counter in an id starts again with every page. A shared id would replace somebody's footage.
  it('no two files ever share one, however many there are', () => { const all = Array.from({ length: 50000 }, () => newFileId()); expect(new Set(all).size).toBe(all.length); expect(all.every(id => /^m_[0-9a-z]{9}$/.test(id))).toBe(true); });
  it('clips of one project stay apart after many sessions', () => { const all = Array.from({ length: 5000 }, () => newId('c')); expect(new Set(all).size).toBe(all.length); expect(all.every(id => /^c_[0-9a-z]{7}$/.test(id))).toBe(true); });
});
