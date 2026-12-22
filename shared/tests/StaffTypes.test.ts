import { describe, expect, it } from 'vitest';
import { cleanStaffText } from '../src/systems/StaffTypes';

describe('cleanStaffText', () => {
  it('makes one trimmed line without direction controls', () => {
    expect(cleanStaffText('  Down\n\tat \u202e10\u2066  ')).toBe('Down at 10');
    expect(cleanStaffText(' \n ')).toBe('');
    expect(cleanStaffText('<b>5 < 6</b>')).toBe('<b>5 < 6</b>');
  });
});
