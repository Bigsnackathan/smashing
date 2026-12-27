import { describe, expect, it } from 'vitest';
import { TROUBLE, levelFor } from '../../src/combat/Response';
describe('response levels', () => {
  it('never skips a step, however much was destroyed', () => { expect(levelFor(1e6, 1, 0)).toBe(1); expect(levelFor(1e6, 1, 1)).toBe(2); expect(levelFor(1e6, 1, 5)).toBe(5); });
  it('needs more trouble on the relaxed setting', () => { expect(levelFor(TROUBLE[1], 1, 0)).toBe(1); expect(levelFor(TROUBLE[1], 2.2, 0)).toBe(0); });
  it('peaceful never answers', () => { expect(levelFor(1e9, Infinity, 5)).toBe(0); });
});
