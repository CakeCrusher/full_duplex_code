import type { Observation, ObservationKind, TurnState } from '../../core/adapter.ts';
import { AgentObserver, type Logger, type ToolUse } from '../../core/agent-observer.ts';
import { observation as makeObservation } from '../../core/observation.ts';
import { hermesProfile } from './profile.ts';
import { hermesContext } from './context.ts';
import { receivedRequest } from './message.ts';

// The gateway events that say what Hermes did, in the core's terms. Left out: the streamed pieces of a reply and of its
// reasoning (the whole message comes once it is over), usage, and listings that changed elsewhere. `prompt` is the
// turn's input: the gateway shows an input to every viewer as it is queued, and its turn starting names it.
const KINDS: Record<string, ObservationKind> = {
  'prompt': 'prompt', 'message.interim': 'text', 'message.complete': 'turn_end',
  'tool.start': 'tool', 'tool.complete': 'tool',
  'approval.request': 'attention', 'clarify.request': 'attention', 'approval.settled': 'event', 'clarify.settled': 'event', 'approval.cancelled': 'event',
  'subagent.start': 'event', 'subagent.complete': 'event', 'subagent.tool': 'tool', 'subagent.progress': 'event',
  'todo.updated': 'event', 'status.update': 'event', 'background.complete': 'event', 'session.updated': 'event', 'error': 'event',
};
// A subagent's own work: its start and its summary are the main thread's news.
const CHILD = new Set(['subagent.tool', 'subagent.progress']);
// A stored message's text: a string, or a list of parts.
export const rowText = (content: unknown): string => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map(part => typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '').filter(Boolean).join('\n') : '';

// Translates the gateway's events for the session the companion follows into shared Observations, conversation and state.
export class HermesObserver extends AgentObserver {
  sessionId?: string;
  turn: TurnState = 'unknown';
  /** A turn runs (from its start until the reply is complete), the session's current execution (session.steer names it), and its title. */
  running = false; generation?: number; title?: string;
  /** Each input waiting in the session's queue, by its admission, until its turn starts. */
  queued = new Map<string, string>();
  /** The last message Hermes surfaced in this turn: the reply that ends it is not counted twice when it repeats it. */
  lastText = '';
  constructor({ sessionId, clean = String, log = () => {} }: { sessionId?: string; clean?: (text: string) => string; log?: Logger }) {
    super({ agent: { profile: hermesProfile, context: hermesContext, receivedRequest }, clean, log });
    this.sessionId = sessionId;
  }
  /** Follows a session, from a snapshot of it (session.resume): its earlier messages become history, never live context. */
  adopt(id: string, snapshot: Record<string, any>, history: boolean) {
    this.sessionId = id;
    this.running = snapshot.running === true;
    if (typeof snapshot.execution_generation === 'number') this.generation = snapshot.execution_generation;
    if (typeof snapshot.info?.title === 'string' && snapshot.info.title.trim()) this.title = snapshot.info.title.trim();
    this.queue(snapshot.pending);
    if (history) this.restore(Array.isArray(snapshot.display_messages) ? snapshot.display_messages : snapshot.messages);
    this.turn = this.running ? 'working' : this.turn;
    this.status(this.running ? 'working' : 'idle', this.running ? 'Hermes is working' : 'Hermes is ready');
  }
  restore(rows: unknown) {
    if (!Array.isArray(rows)) return;
    let count = 0;
    for (const row of rows) {
      const text = rowText(row?.content ?? row?.text);
      if (row?.role === 'user' && text) { this.observe('prompt', { text }, false); this.input(text, { source: 'history' }, false); }
      else if (row?.role === 'assistant' && text) { this.observe('message.interim', { text }, false); this.textDelta(text, { source: 'history' }, false); }
      else if (row?.role === 'tool') {
        // In the shapes the gateway sends live, so the same table applies: what the tool was asked, then what it answered.
        const name = row.tool_name ?? row.name ?? 'tool';
        if (row.args && typeof row.args === 'object') this.observe('tool.start', { name, args: row.args }, false);
        if (text || !row.args) this.observe('tool.complete', { name, result: text }, false);
      } else continue;
      count++;
    }
    this.log({ type: 'agent.transcript', restored: count });
  }
  /** Inputs waiting in the session's queue (session.info, or a snapshot's), with their text. */
  queue(pending: unknown) {
    if (!Array.isArray(pending)) return;
    for (const row of pending) {
      if (typeof row?.admission_id !== 'string' || typeof row.text !== 'string' || this.queued.has(row.admission_id) || row.status !== 'queued') continue;
      this.queued.set(row.admission_id, row.text);
      if (this.queued.size > 100) this.queued.delete(this.queued.keys().next().value!);
    }
  }
  /** One event of the gateway's stream; another session's are not this observer's. */
  event(params: Record<string, any>) {
    if (!this.sessionId || params.session_id !== this.sessionId) return;
    const type: string = params.type, payload: Record<string, any> = params.payload && typeof params.payload === 'object' ? params.payload : {};
    if (typeof params.execution_generation === 'number') this.generation = params.execution_generation;
    if (type === 'session.info') {
      this.queue(payload.pending);
      if (typeof payload.running === 'boolean') this.running = payload.running;
      return;
    }
    if (type === 'session.title' && typeof payload.title === 'string') { this.title = payload.title.trim() || undefined; return; }
    if (type === 'session.updated' && payload.operation === 'rename' && typeof payload.title === 'string') this.title = payload.title.trim() || undefined;
    if (type === 'message.start') {
      this.log({ type: 'agent.hook', name: type, admission: params.admission_id, generation: params.execution_generation, payload });
      this.running = true; this.lastText = '';
      const admission = typeof params.admission_id === 'string' ? params.admission_id : undefined;
      const text = admission ? this.queued.get(admission) : undefined;
      if (admission) this.queued.delete(admission);
      // A turn with no input the viewers were shown (a background process finishing, say) starts without a prompt.
      if (text !== undefined) { this.observe('prompt', { text }); this.input(text, { source: 'gateway' }); }
      else this.turn = 'working';
      this.status('working', 'Hermes is working');
      return;
    }
    if (!Object.hasOwn(KINDS, type)) return;
    this.log({ type: 'agent.hook', name: type, payload });
    const name = payload.tool_name ?? payload.name;
    if (type === 'message.interim' && typeof payload.text === 'string') { this.lastText = payload.text; this.textDelta(payload.text, { source: type }); }
    if (type === 'message.complete') {
      this.running = false;
      const text = typeof payload.text === 'string' ? payload.text : '';
      if (text && text !== this.lastText) this.textDelta(text, { source: type });
    }
    this.observe(type, payload);
    if (type === 'tool.start') this.status('working', `Hermes is using ${name}`);
    if (type === 'tool.complete') this.status('working', payload.is_error ? `${name} reported a failure` : `Hermes finished ${name}`);
    if (type === 'approval.request' || type === 'clarify.request') this.status('needs_attention', 'Hermes is waiting for an answer in the terminal');
    if (['approval.settled', 'clarify.settled', 'approval.cancelled'].includes(type)) this.status(this.running ? 'working' : 'idle', this.running ? 'Hermes is working' : 'Hermes is ready');
    if (type === 'message.complete') {
      if (payload.status === 'error') this.status('failed', 'Hermes reported an error');
      else this.status('idle', payload.status === 'interrupted' ? 'Hermes was interrupted' : 'Hermes finished responding');
    }
  }
  /** A question the gateway put to the session's viewers (answered in the terminal), by its method: logged. */
  asked(method: string) { this.log({ type: 'hermes.server_request', method }); }
  /** One observation, of a live event (emit) or of history (not emitted, and not moving the turn). */
  observe(name: string, payload: Record<string, any>, emit = true) {
    const child = CHILD.has(name);
    let kind = KINDS[name] ?? 'event';
    if (name === 'tool.complete' && payload.is_error) kind = 'tool_failure';
    if (name === 'message.complete' && payload.status === 'error') kind = 'turn_failed';
    if (emit && !child) this.turn = this.nextTurn(name, payload);
    this.add(makeObservation({ kind, name, text: this.clean(JSON.stringify({ type: name, ...payload })), at: Date.now(), state: this.turn, child }), emit);
  }
  nextTurn(name: string, payload: Record<string, any>): TurnState {
    switch (name) {
      case 'prompt': case 'message.interim': case 'tool.start': case 'tool.complete': case 'subagent.start': return 'working';
      case 'approval.request': case 'clarify.request': return 'needs_operator';
      case 'approval.settled': case 'clarify.settled': case 'approval.cancelled': return this.running ? 'working' : this.turn;
      case 'message.complete': return payload.status === 'error' ? 'failed' : 'turn_finished';
      default: return this.turn;
    }
  }
  /** A finished tool call: its end carries its name, what it was asked and what it answered. */
  override toolUse(observation: Observation): ToolUse | undefined {
    if (observation.name !== 'tool.complete') return;
    const raw = observation.raw, tool = raw.tool_name ?? raw.name;
    return typeof tool === 'string' ? { tool, input: raw.args ?? {}, response: raw.result } : undefined;
  }
}
