// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AnalysisExplanation } from '@/components/AnalysisExplanation';
import { computedAdvisorExplanation } from '@/lib/advisor/evidence';
afterEach(cleanup);
it('shows the deterministic answer and counterpoint when language generation is unavailable', () => {
  const analysis = computedAdvisorExplanation({ sport: 'MIXED', title: 'Research', modelVersion: 'none', source: 'fixture', asOf: '2026-11-15T16:00:00Z', limitations: [],
    facts: [{ id: 'search', label: 'Search', value: 'No current recorded quotes match your target.' }, { id: 'scope', label: 'Scope', value: 'Research only.' }, { id: 'target', label: 'Target', value: '+400' }] });
  render(<AnalysisExplanation analysis={analysis}/>);
  expect(screen.getByRole('heading', { name: 'Recorded evidence' })).toBeTruthy();
  expect(screen.getByText('No current recorded quotes match your target.', { selector: 'p' })).toBeTruthy();
  expect(screen.getByText(/target payout does not establish/)).toBeTruthy();
});
