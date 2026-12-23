import { describe, expect, it } from 'vitest';
import { projectProblem } from './cloudConfig';

const PROD = 'https://prodref.supabase.co';
const STAGING = 'https://stagingref.supabase.co';

describe('projectProblem', () => {
  it('accepts each environment on its own database', () => {
    expect(projectProblem(PROD, 'production', 'prodref')).toBeNull();
    expect(projectProblem(STAGING, 'preview', 'prodref')).toBeNull();
    expect(projectProblem(STAGING, undefined, undefined)).toBeNull();
  });

  it('refuses the production database outside Production, and the reverse', () => {
    expect(projectProblem(PROD, 'preview', 'prodref')).toContain('Only the Production');
    expect(projectProblem(PROD, 'development', 'prodref')).toContain('Only the Production');
    expect(projectProblem(PROD, undefined, 'prodref')).toContain('Only the Production');
    expect(projectProblem(STAGING, 'production', 'prodref')).toContain('must use');
  });

  it('refuses a Vercel build that does not say which database is production', () => {
    expect(projectProblem(STAGING, 'preview', undefined)).toContain('NUDGE_PRODUCTION_REF');
  });
});
