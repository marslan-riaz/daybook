import { describe, expect, it } from 'vitest';
import { taskTable } from '@/domain/exportTable';
import { emptyDraft } from '@/domain/tasks';
import type { Task } from '@/domain/types';
import { tablesToXlsx } from './xlsx';

describe('xlsx export', () => {
  it('writes a valid .xlsx (zip) file', async () => {
    const task: Task = {
      ...emptyDraft('2026-11-11'),
      title: 'Report',
      id: 'a',
      status: 'completed',
      completedAt: '2026-11-11T10:00:00.000Z',
      sortOrder: 0,
      timerStartedAt: null,
      seriesId: null,
      occurrenceDate: null,
      source: 'manual',
      agentName: null,
      createdAt: '',
      updatedAt: '',
    };
    const table = taskTable([task], {
      from: '2026-11-09',
      to: '2026-11-15',
      pending: true,
      completed: true,
      description: true,
      notes: false,
      reminders: false,
    });
    const bytes = await tablesToXlsx([table]);
    // ZIP signature "PK\x03\x04".
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(bytes.length).toBeGreaterThan(1000);
  });
});
