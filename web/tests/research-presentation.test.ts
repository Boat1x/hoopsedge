import { expect, it } from 'vitest';
import { dateLink } from '@/lib/slateDate';
import { researchEventOrder } from '@/lib/research';
import type { AdvisorEvent } from '@/lib/advisor/types';

it('preserves one selected date when navigation and the NBA date provider both apply it', () => {
  const href = dateLink(dateLink('/nba?view=picks#saved', '2026-11-16'), '2026-11-17');
  expect(href).toBe('/nba?view=picks&d=2026-11-17#saved');
});

it('puts live and upcoming games before finals, with recent finals first', () => {
  const rows = [
    { id:'old-final',status:'final',startsAt:'2026-11-12T20:00:00Z' },
    { id:'upcoming',status:'scheduled',startsAt:'2026-11-16T20:00:00Z' },
    { id:'recent-final',status:'final',startsAt:'2026-11-15T20:00:00Z' },
    { id:'live',status:'live',startsAt:'2026-11-16T18:00:00Z' },
  ] as AdvisorEvent[];
  expect(rows.sort(researchEventOrder).map(e => e.id)).toEqual(['live','upcoming','recent-final','old-final']);
});
