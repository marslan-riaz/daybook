// Local fixture transport only. The caller supplies an already claimed fake job.
// Reuse its lease and directory after transport failure. Never acquire a new job.
import { replayCycle, runCycle, type Request } from '../cycle.mts';

export const pilot = {
  p_project: 'synthetic-cycle',
  p_profile: 'fix_passes',
  p_revision: '11329de575ed9fd1453df1b3c6e05ca5abf98417',
} as const;

export interface FixtureClaim {
  p_request: string;
  p_task: string;
  p_lease: string;
}

export async function deliverCycle(dir: string, origin: string, syntheticSession: string, claim: FixtureClaim) {
  const { p_task, p_request, p_lease } = claim;
  if (!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(origin)) throw Error('Local stack required');
  async function send(events: unknown) {
    const reply = await fetch(origin + '/rest/v1/rpc/fixture_cycle', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { Authorization: 'Bearer ' + syntheticSession, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_task, p_request, p_lease, p_events: events }),
    });
    if (!reply.ok) throw Error('Synthetic claim or evidence refused: ' + reply.status);
    return reply.json();
  }
  const permission = await send(null);
  if (!permission || !['start', 'recover'].includes(permission.mode)
    || typeof permission.run !== 'string' || !/^[a-f0-9-]{36}$/.test(permission.run)) {
    throw Error('Invalid fixture permission');
  }
  const input: Request = {
    ticketId: 'fixture-' + p_task, runId: 'fixture-' + permission.run,
    approved: true, synthetic: true, scenario: 'fix_passes',
  };
  const result = await (permission.mode === 'start' ? runCycle : replayCycle)(dir, input);
  if (result.status !== 'ready_for_review') throw Error('Uncertain fixture. Human intervention required.');
  const ack = await send(result.events);
  if (ack?.run !== permission.run || ack?.ticket !== p_task || ack?.count !== 5
    || typeof ack.replayed !== 'boolean') throw Error('Unconfirmed delivery');
  return { ...result, deliveryReplayed: ack.replayed };
}
