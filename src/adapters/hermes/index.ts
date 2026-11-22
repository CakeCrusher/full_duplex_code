import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../core/command.ts';
import type { AgentAdapter, AgentDefinition, AgentLaunch, AgentSession, VoiceRequest } from '../../core/adapter.ts';
import { hermesProfile } from './profile.ts';
import { hermesContext } from './context.ts';
import { hermesForkArgs, profileArgs, readHermesArgs, readsNoProfile, namesFolder } from './arguments.ts';
import { HermesObserver } from './observer.ts';
import { attachGateway, HermesGateway, type Attachment } from './gateway.ts';
import { deliver } from './delivery.ts';
import { receivedRequest, turnText } from './message.ts';
import { hermesHome, SKILL_NAME, writeSkill } from './skill.ts';

// A live session as the gateway lists it (session.list).
interface Listed { session_id: string; source?: string; started_at?: number; title?: string }
const real = (folder: string) => { try { return fs.realpathSync(folder); } catch { return folder; } };

// Hermes: observed and reached through the Hermes gateway, the daemon that owns its sessions, where the companion is a
// viewer of the terminal's session beside the terminal itself. fdc's instructions come as a skill the session preloads.
export class HermesAdapter extends EventEmitter implements AgentAdapter {
  readonly profile = hermesProfile;
  readonly observations: HermesObserver;
  readonly sockets = {};
  session: AgentSession;
  gateway: HermesGateway;
  /** Where Hermes's skills are, when given (tests); otherwise Hermes says. */
  home?: string;
  ready = false; closed = false;
  /** When the launcher started the command (undefined until then). */
  startedAt?: number;
  /** The launch preloads the companion's skill, which marks the session as one of fdc's. */
  marked = false;
  /** The session to follow, when the command names it (--resume ID); the one followed. */
  wanted?: string; followed?: string;
  /** The session the bridge knows. */
  known?: string;
  /** The sessions live before the terminal opened its own. */
  before?: Set<string>;
  /** The loop that finds and follows the session runs; what ends its wait early; why the gateway last refused the session. */
  following = false; wake = () => {}; refusal?: string;
  constructor(session: AgentSession, { attach, home }: { attach?: () => Promise<Attachment>; home?: string } = {}) {
    super();
    this.session = session; this.home = home; this.known = session.sessionId;
    this.observations = new HermesObserver({ sessionId: session.sessionId, clean: session.clean, log: session.log });
    const env: NodeJS.ProcessEnv = { ...process.env }; delete env.OPENAI_API_KEY; delete env.TYPESAFE_API_KEY;
    const profile = profileArgs(session.agentArgs);
    this.gateway = new HermesGateway({ attach: attach ?? (() => attachGateway(profile, env)) });
    this.gateway.on('event', params => this.observations.event(params));
    this.gateway.on('request', ({ method, session_id }) => { if (session_id === this.observations.sessionId) this.observations.asked(method); });
    this.gateway.on('fault', error => this.emit('fault', error));
    this.gateway.on('close', () => { if (this.ready) { this.ready = false; this.emit('connection', false); } void this.follow(); });
  }
  async launch(): Promise<AgentLaunch> {
    const { agentArgs, forkOf, instructions } = this.session;
    // The terminal's environment, which a fork's window does not inherit: the Hermes home it uses.
    const env: Record<string, string> = process.env.HERMES_HOME ? { HERMES_HOME: process.env.HERMES_HOME } : {};
    if (forkOf) return { command: 'hermes', args: ['--resume', await this.fork(forkOf), ...hermesForkArgs(agentArgs)], env, files: {} };
    const { resume, sessionId } = readHermesArgs(agentArgs);
    this.wanted = sessionId ?? this.session.sessionId;
    // A new session preloads the companion's skill. A resumed one keeps the skills it was started with (Hermes refuses a
    // resume that names others), and a launch that reads no profile takes none (Hermes refuses the two together).
    this.marked = !resume && !readsNoProfile(agentArgs);
    const files: Record<string, string> = this.marked ? { [SKILL_NAME]: writeSkill(this.home ?? hermesHome(profileArgs(agentArgs)), instructions) } : {};
    void this.follow();
    return { command: 'hermes', args: this.marked ? [...agentArgs, '--skills', SKILL_NAME] : [...agentArgs], env, files };
  }
  /** The launcher started Hermes in the terminal: its session appears on the gateway from here. */
  started() { this.startedAt = Date.now(); this.wake(); void this.follow(); }
  /** Waits, unless something happens that the loop should look at now. */
  pause(ms: number) { return new Promise<void>(resolve => { const timer = setTimeout(resolve, ms); timer.unref(); this.wake = () => { clearTimeout(timer); resolve(); }; }); }
  /**
   * Finds the session the terminal opens and follows it, and follows it again after a lost connection. The companion
   * never starts the gateway: Hermes does, as its terminal starts.
   */
  async follow() {
    if (this.following) return; this.following = true;
    try {
      let refused: string | undefined;
      while (!this.closed) {
        if (!this.gateway.connected) {
          const failed = await this.gateway.connect().then(() => undefined, (error: Error) => error);
          if (this.closed) return;
          if (failed) {
            if (failed.message !== refused) { refused = failed.message; this.session.log({ type: 'hermes.gateway_unavailable', message: failed.message }); }
            // None runs yet: looked for again once Hermes has been started, and each second from then.
            await this.pause(this.startedAt === undefined ? 600000 : 1000);
            continue;
          }
          refused = undefined;
          // Seen before the terminal started: the sessions live now are not the one it will open.
          if (!this.before) this.before = new Set(this.startedAt === undefined ? (await this.live()).map(row => row.session_id) : []);
        }
        const id = this.followed ?? this.wanted ?? await this.find();
        // Once per connection: a second subscription would bring every event twice.
        if (id && !(this.ready && this.followed === id)) await this.adopt(id);
        if (this.ready) return;
        await this.pause(500);
      }
    } finally { this.following = false; }
  }
  async live(): Promise<Listed[]> { return (await this.gateway.call('session.list', { limit: 200 })).result?.sessions ?? []; }
  /**
   * The terminal's new session, which Hermes names to no one outside: the terminal session started in this folder since
   * the command was, with the companion's skill. (A resumed one is named by the command: arguments.ts.)
   */
  async find(): Promise<string | undefined> {
    if (this.startedAt === undefined) return;
    // A session Hermes brings back from its store is listed as local: only a new one carries its terminal's label.
    const rows = (await this.live()).filter(row => (row.source === 'cli' || row.source === 'tui') && !this.before?.has(row.session_id));
    // Started since the command was (the gateway's clock is this computer's).
    const since = this.startedAt;
    for (const row of rows.filter(row => (row.started_at ?? 0) * 1000 >= since - 1000)) {
      const info = (await this.gateway.call('session.info', { session_id: row.session_id })).result;
      const skills = info?.launch_request?.skills;
      if (this.marked && !(Array.isArray(skills) && skills.includes(SKILL_NAME))) continue;
      if (!namesFolder(this.session.agentArgs) && typeof info?.cwd === 'string' && real(info.cwd) !== real(this.session.cwd)) continue;
      return row.session_id;
    }
  }
  /** Follows the session from a snapshot of it (its earlier messages become history): requests can reach it from now on. */
  async adopt(id: string) {
    const resumed = await this.gateway.call('session.resume', { session_id: id, display_projection: true });
    if (!resumed.result) {
      const message = resumed.error?.message ?? 'no answer';
      if (message !== this.refusal) { this.refusal = message; this.session.log({ type: 'hermes.attach_failed', sessionId: id, message }); }
      return;
    }
    this.refusal = undefined;
    // Under the ID the gateway keeps it by, which its events carry.
    if (typeof resumed.result.session_id === 'string' && resumed.result.session_id) id = resumed.result.session_id;
    // Its earlier messages once, when it is first followed: not again after a lost connection.
    const first = this.followed !== id; this.followed = id;
    this.observations.adopt(id, resumed.result, first);
    this.session.log({ type: 'hermes.attached', sessionId: id, source: resumed.result.info?.source, running: resumed.result.running, skills: resumed.result.info?.launch_request?.skills });
    if (id !== this.known) { this.known = id; this.emit('session', id); }
    this.ready = true; this.emit('connection', true);
  }
  /** Hermes branches a session only between turns: while it works, words that would open a fork go to it instead. */
  forkable() { return !this.observations.running; }
  /**
   * A fork (forks.ts): Hermes's own branch of the session (what /branch does), named, then opened in its window with
   * --resume. The branch keeps what the session was started with, the companion's skill included.
   */
  async fork(forkOf: string): Promise<string> {
    await this.gateway.connect();
    const main = await this.gateway.call('session.resume', { session_id: forkOf });
    try {
      const snapshot = main.result;
      if (!snapshot) throw new Error(`Hermes gateway: ${main.error?.message ?? 'no snapshot of the session'}`);
      const busy = 'Hermes branches a session only between turns, and this one is working';
      if (snapshot.running) throw new Error(busy);
      const branched = await this.gateway.call('session.mutate', { session_id: forkOf, operation: 'branch', payload: this.session.name ? { title: this.session.name } : {},
        request_id: randomUUID(), expected_revision: snapshot.revision, expected_generation: snapshot.execution_generation });
      const id = branched.result?.branched_session_id;
      if (typeof id !== 'string') throw new Error(branched.error?.message === 'session_busy' ? busy : `Hermes could not branch the session: ${branched.error?.message ?? 'it named no branch'}`);
      this.session.log({ type: 'hermes.forked', from: forkOf, sessionId: id, copied: branched.result.copied_messages });
      this.wanted = id; this.startedAt = Date.now();
      await this.adopt(id);
      if (!this.ready) throw new Error('Hermes made the branch, and the companion could not follow it');
      return id;
    } finally {
      // The main session is not the fork's to follow: its events reached this connection while it was read.
      if (main.result?.subscription_id) void this.gateway.call('session.detach', { session_id: forkOf, subscription_id: main.result.subscription_id });
    }
  }
  deliver(request: VoiceRequest) { return deliver(this.gateway, this.observations, request, this.session.log); }
  history() { return this.observations.observations; }
  /** The session's title, as Hermes lists it (the operator's /title, or the one Hermes made up for it). */
  async sessionName() {
    const id = this.observations.sessionId;
    if (!id) return;
    if (this.observations.title) return this.observations.title;
    const title = (await this.live()).find(row => row.session_id === id)?.title;
    return typeof title === 'string' && title.trim() ? title.trim() : undefined;
  }
  close() { this.closed = true; this.ready = false; this.wake(); this.gateway.close(); this.observations.close(); }
}

export function doctor() {
  const version = runCommand('hermes', ['--version']);
  const model = runCommand('hermes', ['config', 'get', 'model']);
  const configured = model.status === 0 && /\S/.test(String(model.stdout ?? ''));
  return { report: { hermes: String(version.stdout ?? '').split('\n')[0]?.trim() || 'not found', hermesModel: configured ? 'configured' : 'none' }, ok: version.status === 0 && configured };
}

export const hermes: AgentDefinition = {
  canFork: true,
  profile: hermesProfile,
  context: hermesContext,
  readArgs: readHermesArgs,
  observationModes: [],
  receivedRequest,
  toolCall: (event: string, data: any) => event === 'tool.complete' && typeof data?.name === 'string' ? data.name : undefined,
  // What the delivery hands the gateway: session.steer during a turn, prompt.submit otherwise, with this text.
  wire: (request: VoiceRequest) => ({ text: turnText(request) }),
  create: session => new HermesAdapter(session),
  doctor,
  usage: {
    examples: ['hermes', 'hermes --tui', 'hermes --resume SESSION_ID'],
    notes: `hermes: the companion follows the terminal's session on the Hermes gateway, as a second viewer,
  where requests steer the running turn (session.steer) or start one (prompt.submit). fdc's
  instructions come as a skill (fdc-voice, kept in the profile's skills) that each new session
  preloads; a resumed session keeps what it was started with. Resume by ID (--resume local-…):
  -c and a resume by title are refused, since the companion can't tell which session Hermes picks,
  and so are -z, -Q and --format, which open no session to talk to. The classic terminal shows only
  what is typed there; with --tui it also shows the voice's requests and their replies.`,
  },
};
