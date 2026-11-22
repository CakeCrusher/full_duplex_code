import type { DeliveryResult, VoiceRequest } from '../../core/adapter.ts';
import type { HermesGateway } from './gateway.ts';
import type { HermesObserver } from './observer.ts';
import { turnText } from './message.ts';

// Delivers a request into the session as a viewer beside the terminal. While a turn runs, session.steer: Hermes adds it
// to the turn after its current tool calls, as a message from the user (not prompt.submit, which by Hermes's default
// busy mode would interrupt the turn's model call). Otherwise, or when no running turn took it, prompt.submit starts a
// turn; its input ID is the request's, so the gateway admits it once. A call with no answer is never followed by another.
export async function deliver(gateway: HermesGateway, observer: HermesObserver, request: VoiceRequest, log: (event: Record<string, unknown>) => void): Promise<DeliveryResult> {
  const sessionId = observer.sessionId, text = turnText(request);
  if (!sessionId || !gateway.connected) return { state: 'uncertain', error: new Error('Hermes has not opened its session yet.') };
  if (observer.running && typeof observer.generation === 'number') {
    const steered = await gateway.call('session.steer', { session_id: sessionId, text, execution_generation: observer.generation });
    log({ type: 'hermes.delivery', id: request.id, via: 'session.steer', generation: observer.generation, status: steered.result?.status, error: steered.error?.message });
    // Hermes took it for the running turn: it shows no viewer when the turn reads it, so this is its arrival.
    if (steered.result?.status === 'queued') { observer.input(text, { source: 'session.steer' }); return { state: 'sent' }; }
    // No turn took it (it ended meanwhile, or another began): Hermes says so by refusing the call, or by answering that
    // nothing was delivered. Then the request starts the next turn. Anything else may have reached it.
    const untaken = steered.error ? steered.error.code !== -1 : steered.result?.delivered === false;
    if (!untaken) return { state: 'uncertain', error: new Error(`Hermes did not confirm the request: ${steered.error?.message ?? steered.result?.status ?? 'no answer'}`) };
  }
  const submitted = await gateway.call('prompt.submit', { session_id: sessionId, input_id: request.id, text });
  log({ type: 'hermes.delivery', id: request.id, via: 'prompt.submit', admission: submitted.result?.admission_id, status: submitted.result?.status, error: submitted.error?.message });
  if (typeof submitted.result?.admission_id === 'string') return { state: 'sent' };
  return { state: 'uncertain', error: new Error(`Hermes did not take the request: ${submitted.error?.message ?? 'no admission'}`) };
}
