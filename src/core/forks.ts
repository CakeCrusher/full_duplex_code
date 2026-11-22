import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AgentAdapter, Observation } from './adapter.ts';
import type { AgentObserver } from './agent-observer.ts';
import { QUIET_TURN_MS, TURN_ENDS, type Harness } from './bridge.ts';
import { forkBack, forkFailed, forkNote, forkOpened } from './prompts.ts';
import { closeWindow, openWindow, windowAlive, writeScript } from './window.ts';
import { perceive } from './perceived.ts';
import { contextData } from './context-rules.ts';

/** The tags the conversation record (perceived.ts) carries where a fork began and ended: the voice, Jev and both sessions read them as they are. */
export const FORK_STARTED = '<fork started>', FORK_ENDED = '<fork ended>';

// Words the operator turns aside with (a question for themselves, or a fork they ask for by name) go to a fork of the
// agent's session, opened in a terminal window of its own, whether the main session is working or idle (Jev decides
// which words, and when the operator has left the matter: jev.ts, turn.ts).
// Delegation doesn't change: the conversation from the cursor to the latest words goes to whichever session is in focus,
// and GPT Live carries what it learns in either. The voice hears the focused session's work; the main session's weighs
// nothing for it (nor for Standby) meanwhile, and on the way back the voice picks up what the main session did meanwhile,
// as one batch after the way back, never anything it heard already (the operator, Nov 20). What a voice that wasn't live
// missed (on Standby, or reconnecting) it gets the same way (heard): a fork's answer that came on Standby is its news. A
// fork doesn't last: on the way back to the main session fdc stops following it and closes its window (the agent there
// ends; its conversation is saved), and the next words for a fork open a new one. One fork at a time: a fork of a fork is
// not offered.

export type Focus = 'main' | 'fork';

/**
 * What a fork is called in the agent's list of sessions: the forked session's name, "fork" and when it was made (local
 * time, to the minute), as the operator asked (Nov 20): main-fork-2026-11-20-1432. One way for every agent; each adapter
 * reads the session's name and gives the fork its own the agent's way (AgentAdapter.sessionName, AgentSession.name).
 */
export function forkName(original: string, at = new Date()) {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${original.replace(/\s+/g, ' ').trim().slice(0, 80)}-fork-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}`;
}

export class Forks {
  bridge: Harness;
  focus: Focus = 'main';
  /** The fork in focus, if one is (fdc follows no other), whether its channel is connected, and how many forks this run opened. */
  adapter?: AgentAdapter; ready = false; count = 0;
  /** Where the fork in focus is served on the bridge: each fork has its own, so one left behind (its window, should it stay open) can't take the next one's place. */
  route = '';
  /** What the fork in focus is told as it starts: fdc's instructions and that it is a fork (an agent that takes them through its hook gets these there: endpoints.ts). */
  instructions = '';
  /** How long a fork has to connect once its window opened (Claude Code asks the operator to confirm its channel there first). */
  static START_MS = 60000; starting?: NodeJS.Timeout;
  /** When a request last went to the fork, and when the fork last ended a turn (as the agent reports it): between the two its answer is on the way. */
  asked = 0; answered = 0; active = 0;
  /** Its answer is on the way: not for ever, when it reports no end and does nothing (as for the main session's turn, bridge.ts). */
  get busy() { return this.asked > this.answered && Date.now() - Math.max(this.asked, this.active) < QUIET_TURN_MS; }
  open: typeof openWindow; shut: typeof closeWindow;
  /** The window of the fork in focus: its script, and the app that opened it. */
  window?: { script: string; how: string };
  constructor(bridge: Harness, { open = openWindow, shut = closeWindow }: { open?: typeof openWindow; shut?: typeof closeWindow } = {}) { this.bridge = bridge; this.open = open; this.shut = shut; }
  /**
   * Words can go to a fork when the agent can fork and the main session has a conversation to fork: a turn of its own, or
   * one it resumed (its prompts and messages are observed). A new session has none until its first turn: asked aside
   * as the operator's first words (forks open whether the agent works or not, since Nov 18), Claude found "no
   * conversation" to fork and its window closed at once (Nov 19). An agent that can't fork a session at every moment says
   * when it can (`forkable`: Hermes, only between turns). Jev decides which words.
   */
  get possible() { const b = this.bridge; return Boolean(b.agent.canFork) && Boolean(b.sessionId) && (this.focus === 'fork' || (b.adapter.forkable?.() ?? true)) && b.observer.observations.some(o => o.kind === 'prompt' || o.kind === 'text'); }
  /**
   * Where each session is in the conversation record: when its last request was cut from it (mediator.ts, send). A fork
   * starts where the main session is; the main session, back from it, goes on from its own place, so its next request
   * carries what went to the fork, between the tags.
   */
  cursors: Record<Focus, number> = { main: Date.now(), fork: 0 };
  /** The session the voice hears and requests go to. */
  observer() { return this.focus === 'fork' && this.adapter ? this.adapter.observations : this.bridge.observer; }
  /**
   * What the voice hears of the agent's work, in the order it came: each observation of the session in focus as it comes
   * (the fork's while fdc follows it, the main session's otherwise), as the voice's feed takes it (mediator.ts, observe),
   * whether a voice was live or not; and on the way back, what the main session did while the fork had the focus (`away`),
   * heard then (`heardAt`). Every observation either session sent, for telling the main session's own earlier history (a
   * resumed session's, which it never sent) from its work while a fork had the focus.
   */
  log: Observation[] = []; logged = new WeakSet<Observation>(); heardAt = new WeakMap<Observation, number>(); away: Observation[] = []; sent = new WeakSet<Observation>();
  hear(from: AgentObserver, observation: Observation) {
    this.sent.add(observation);
    if (from === this.observer()) { this.log.push(observation); this.logged.add(observation); }
    else if (from === this.bridge.observer && this.focus === 'fork') this.away.push(observation);
  }
  /**
   * The agent's work the voice heard, or would have heard live, after one time and up to another (when it was heard): the
   * main session's earlier history, then each session's work in its time in focus, and the main session's while a fork had
   * the focus where the way back brought it. A voice that wasn't live (on Standby, or reconnecting) catches up from here
   * (voice-sessions.ts, connect), so a fork's answer that came meanwhile reaches it.
   */
  heard(after = 0, until = Infinity): Observation[] {
    const earlier = this.bridge.adapter.history().filter(o => !this.sent.has(o) && o.at > after && o.at <= until);
    return [...earlier, ...this.log.filter(o => { const at = this.heardAt.get(o) ?? o.at; return at > after && at <= until; })];
  }
  /**
   * What the voice missed after a time (heard), before and after the way back made on Standby that it is still to be told
   * (untold): everything heard since that way back, whenever it happened, as voice has been on Standby since.
   */
  missed(after: number) {
    const later = this.log.slice(this.untold?.heard ?? this.log.length), since = new Set(later);
    return { before: this.heard(after).filter(o => !since.has(o)), after: later };
  }
  adapterFor(target?: Focus) { return target === 'fork' && this.adapter ? this.adapter : this.bridge.adapter; }
  /** Opens a fork for the tangent and moves the focus to it; returns what the voice is told. */
  async start(said: string): Promise<string | undefined> {
    const b = this.bridge;
    if (!this.possible || this.focus === 'fork') return;
    const n = ++this.count, runDir = path.join(b.runDir, `fork-${n}`), script = path.join(runDir, 'fork.command');
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    const name = forkName(await this.originalName());
    const adapter = b.agent.create({ ...b.agentSession, runDir, sessionId: undefined, forkOf: b.sessionId, name, window: script, prefix: this.route = `/fork/${n}`, instructions: this.instructions = `${b.agentInstructions}\n\n${forkNote(b.agent)}`, log: event => b.log({ ...event, fork: n }) });
    try {
      // Followed from before its launch: Codex's fork is made there, and can take requests as the launch returns.
      this.adapter = adapter; this.ready = false; this.wire(adapter, n);
      const launch = await adapter.launch({ baseUrl: b.baseUrl, token: b.agentToken });
      const how = this.open(writeScript(script, launch, b.cwd));
      this.window = { script, how };
      this.watch(adapter, script);
      this.focus = 'fork'; this.cursors.fork = this.cursors.main; this.asked = this.answered = this.active = 0; this.away = [];
      // A fork that doesn't start (its window waits for the operator, or the agent failed there) gives the focus, and what was sent to it, back to the main session.
      this.starting = setTimeout(() => { if (this.adapter === adapter && !this.ready) { const told = this.back('the fork did not start'); if (told) b.tell(told); } }, Forks.START_MS);
      this.starting.unref();
      b.log({ type: 'fork.opened', n, from: b.sessionId, name, window: how, said: said.slice(-160) });
      b.focusChanged();
      return this.record(`${FORK_STARTED} ${forkOpened(b.agent, how)}`);
    } catch (error) {
      this.adapter = undefined; this.ready = false;
      void adapter.close();
      b.log({ type: 'fork.failed', n, message: (error as Error).message });
      return forkFailed(b.agent, (error as Error).message);
    }
  }
  /**
   * The main session's name, as its agent lists it, for the fork's: asked of its adapter for a few seconds at most, and the
   * start of its ID when it has none (or the agent doesn't answer).
   */
  async originalName() {
    const b = this.bridge;
    const asked = Promise.resolve().then(() => b.adapter.sessionName?.()).catch(error => { b.log({ type: 'fork.unnamed', message: (error as Error).message }); return undefined; });
    let timer: NodeJS.Timeout | undefined;
    const named = await Promise.race([asked, new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), Forks.NAME_MS); })]).finally(() => clearTimeout(timer));
    return named?.trim() || b.sessionId!.slice(0, 8);
  }
  static NAME_MS = 3000;
  /**
   * Back to the main session: requests go to it again, and the fork is left behind, its window closed. The voice picks up
   * what the main session did while the fork had the focus, as one batch, then hears its work as it comes: told now
   * (`now`), the batch follows the way back once whoever made it has told it (as it returns, or as the turn that made it
   * ends: turn.ts, mediator.ts decided); told when the voice wakes (quiet), it follows it then (voice-sessions.ts). Heard
   * from here (heard), none of it comes again.
   */
  back(why: string, now = true): string | undefined {
    const b = this.bridge;
    if (this.focus !== 'fork') return;
    this.focus = 'main';
    b.log({ type: 'fork.back', n: this.count, why });
    const untaken = this.retire(), window = this.window; this.window = undefined;
    if (window) void this.shut(window.script, window.how).then(closed => b.log({ type: 'fork.closed', n: this.count, closed }), error => b.log({ type: 'fork.closed', n: this.count, error: (error as Error).message }));
    b.focusChanged();
    const at = Date.now(), meanwhile = this.away.filter(o => !this.logged.has(o)); this.away = [];
    for (const observation of meanwhile) { this.log.push(observation); this.logged.add(observation); this.heardAt.set(observation, at); }
    const caught = meanwhile.some(o => !o.child && contextData(b.agent, o) !== undefined);
    const text = `${FORK_ENDED} ${forkBack(b.agent, b.observer.state, why, caught)}`, told = now ? this.record(text) : text;
    const mediator = b.mediator, live = b.live;
    if (now && caught && mediator && live?.state === 'active') setImmediate(() => { if (b.mediator === mediator && live.state === 'active') mediator.feed.catchUp(meanwhile, at); });
    // What the fork hadn't taken goes to the main session now, after the decisions under way (which may send it themselves).
    if (untaken && mediator) mediator.inTurn(() => mediator.send(randomUUID(), [], null));
    return told;
  }
  /**
   * The conversation is quiet (voice goes on Standby, or is on it) with a fork in focus that has answered: back to the
   * main session, whose news then wakes the voice. A fork whose answer is still on the way keeps the focus until it has
   * answered. The voice hears of it when it wakes (voice-sessions.ts): it is leaving, or gone, now.
   */
  quiet() {
    if (this.focus !== 'fork' || this.busy) return;
    const heard = this.log.length, text = this.back('the conversation went quiet', false);
    if (text) this.untold = { text, heard };
  }
  /** What a waking voice session is still to be told: the way back made while it was going on Standby, and how much the voice had heard by then (it comes after that, the main session's batch first). */
  untold?: { text: string; heard: number };
  /** What the fork does reaches the page, the record, the voice, Standby and the stage for as long as fdc follows it: until the way back. */
  wire(adapter: AgentAdapter, n: number) {
    const b = this.bridge, observer = adapter.observations, mine = () => this.adapter === adapter;
    observer.on('input', event => b.log({ type: 'agent.input', fork: n, ...event }));
    observer.on('text', event => b.log({ type: 'agent.text', fork: n, ...event }));
    observer.on('observation', ({ raw, ...event }: Observation) => { if (mine()) b.publish({ type: 'agent_observation', fork: n, ...event, text: event.text.slice(0, 20000) }); });
    // What it does in focus is what the voice hears, live or not (heard).
    observer.on('observation', (observation: Observation) => this.hear(observer, observation));
    observer.on('observation', (observation: Observation) => {
      if (!mine() || observation.child) return;
      // Its turn ended: what it was asked is answered (waiting for a permission is not an answer).
      this.active = Date.now();
      if (TURN_ENDS.has(observation.kind)) this.answered = Date.now();
      if (observation.kind !== 'event') b.voiceSessions.activity.add(observation.kind);
      b.stage.observe(observer.toolUse(observation), observation.name === b.agent.profile.turnEnd);
    });
    observer.on('status', event => {
      b.log({ type: 'agent.status', fork: n, ...event });
      // The operator closed the fork's window: back to the main session.
      if (event.state === 'exited' && mine()) { const told = this.back('the fork ended'); if (told) b.tell(told); }
    });
    observer.on('fault', error => b.fault(error));
    adapter.on('connection', (ready: boolean) => { if (!mine()) return; this.ready = ready; if (ready) { clearTimeout(this.starting); b.outbox.dispatchQueued(); } b.publish(b.status()); });
    adapter.on('delivery', ({ id }: { id: string }) => b.outbox.confirm(id));
    adapter.on('session', (id: string) => b.log({ type: 'fork.session', n, sessionId: id }));
    adapter.on('fault', (error: Error) => b.fault(error));
  }
  /**
   * The agent ended in the fork's window, or the operator closed it: back to the main session. Seen from the window's
   * process (window.ts), as not every agent reports its end: Codex's thread lives on in fdc's app server, where requests
   * would go on reaching a fork nobody sees.
   */
  static WATCH_MS = 2000; watching?: NodeJS.Timeout;
  watch(adapter: AgentAdapter, script: string) {
    clearInterval(this.watching);
    this.watching = setInterval(() => {
      if (this.adapter !== adapter) return clearInterval(this.watching);
      if (windowAlive(script) !== false) return;
      const told = this.back('the fork ended'); if (told) this.bridge.tell(told);
    }, Forks.WATCH_MS);
    this.watching.unref();
  }
  /** Into the record at once, before the turn's words are sent; the voice is told the same text (perceive keeps it once). */
  record(text: string) { const run = this.bridge.voiceSessions.run; if (run) perceive(run.record, { at: Date.now(), kind: 'thinking', text }); return text; }
  /**
   * Stops following the fork (the way back closes its window). A request the fork hadn't confirmed is taken
   * back as one whose delivery is uncertain (its words are free again, and the voice, told they went, hears so): the way
   * back then sends them to the main session, cut from its own place in the record. Never nowhere.
   */
  retire() {
    const adapter = this.adapter, b = this.bridge; this.adapter = undefined; this.ready = false; clearTimeout(this.starting); clearInterval(this.watching);
    if (!adapter) return false;
    const left = new Error('The fork was left before it took a request: its words go to the main session.');
    const untaken = [...b.outbox.values()].filter(entry => entry.target === 'fork' && (entry.state === 'queued' || entry.state === 'dispatching'));
    for (const entry of untaken) b.outbox.settle(entry, { state: 'uncertain', error: left });
    void adapter.close();
    return untaken.length > 0;
  }
  close() { this.retire(); }
}
