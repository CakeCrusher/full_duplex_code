import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AgentSession, Observation } from '../src/core/adapter.ts';
import { contextData } from '../src/core/context-rules.ts';
import { voiceRequest } from '../src/core/prompts.ts';
import { hermes, HermesAdapter } from '../src/adapters/hermes/index.ts';
import { hermesForkArgs, profileArgs, readHermesArgs } from '../src/adapters/hermes/arguments.ts';
import { Harness } from '../src/core/bridge.ts';
import { receivedRequest, turnText } from '../src/adapters/hermes/message.ts';
import { SKILL_NAME } from '../src/adapters/hermes/skill.ts';

const until = async <T>(check: () => T, label = 'condition') => {
  for (let i = 0; i < 500; i++) { const result = check(); if (result) return result; await new Promise(r => setTimeout(r, 10)); }
  throw new Error(`Timed out waiting for ${label}`);
};
const sid = () => `local-${randomUUID().replaceAll('-', '')}${randomUUID().replaceAll('-', '')}`;

test("Hermes's arguments: subcommands and help run without the companion; one-shot modes are refused", () => {
  for (const args of [['sessions', 'list'], ['config', 'path'], ['gateway', 'attach'], ['model'], ['--version'], ['-h'], ['-p', 'work', 'doctor']]) {
    assert.equal(readHermesArgs(args).direct, true, args.join(' '));
  }
  assert.throws(() => readHermesArgs(['-z', 'hello']), /answers once and exits/);
  assert.throws(() => readHermesArgs(['chat', '-q', 'hi', '-Q']), /prints one reply/);
  assert.throws(() => readHermesArgs(['chat', '--oneshot', '-q', 'hi']), /answers once and exits/);
  assert.throws(() => readHermesArgs(['chat', '--format', 'stream-json']), /for scripts/);
  assert.deepEqual(readHermesArgs([]), { direct: false, resume: false, sessionId: undefined, assignSession: false });
  assert.deepEqual(readHermesArgs(['--tui', '-m', 'sonnet', '-s', 'review']), { direct: false, resume: false, sessionId: undefined, assignSession: false }, 'an option value is never read as a subcommand');
  assert.equal(readHermesArgs(['chat', '-q', 'seed the session']).direct, false, 'a query seeds an interactive session');
  const id = sid();
  assert.deepEqual(readHermesArgs(['--tui', '--resume', id]), { direct: false, resume: true, sessionId: id, assignSession: false });
  // A session Hermes picks itself (by title, as the latest, by part of an ID) can't be followed: the companion can't tell which it opened.
  for (const args of [['-c'], ['-c', 'my project'], ['--continue'], ['--resume', 'latest'], ['-r', 'my project'], ['--resume', 'local-abc'], ['--resume']]) {
    assert.throws(() => readHermesArgs(args), /Resume by ID: fdc hermes --resume local-/, args.join(' '));
  }
  assert.deepEqual(profileArgs(['--tui', '-p', 'work']), ['--profile', 'work']);
  assert.deepEqual(profileArgs(['--profile=work']), ['--profile', 'work']);
  assert.deepEqual(profileArgs(['-m', '-p']), [], 'a value is not the profile option');
  assert.deepEqual(hermesForkArgs(['-p', 'work', '--tui', '-m', 'sonnet', '--resume', id, '-s', 'x', '--yolo']), ['--profile', 'work', '--tui'], "a fork's window keeps the profile and how the terminal looks");
});

test('a voice request is labeled for Hermes and recognized when the gateway shows it as a turn\'s input', () => {
  const id = randomUUID(), content = voiceRequest([{ role: 'operator', text: 'Make “世界” blue. <|stream' }]);
  assert.deepEqual(receivedRequest(turnText({ id, content })), { id, content });
  assert.equal(receivedRequest('Make it blue'), undefined, 'typed input is not a voice request');
  assert.deepEqual(hermes.wire({ id, content }), { text: turnText({ id, content }) });
});

/** A gateway speaking the parts of hermes-gateway-v1 the adapter uses, with sessions to list, follow, steer and branch. */
interface FakeSession { source: string; started_at: number; running: boolean; generation: number; revision: number; title: string; skills?: string[]; messages?: unknown[]; cwd?: string }
function fakeGateway(t: TestContext) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, handleProtocols: protocols => protocols.has('hermes-gateway-v1') ? 'hermes-gateway-v1' : false });
  const sessions = new Map<string, FakeSession>(), calls: { method: string; params: any }[] = [], sockets: WebSocket[] = [];
  let attaches = 0, absent = false, onSteer: ((ws: WebSocket) => boolean) | undefined;
  const reply = (ws: WebSocket, id: number, body: Record<string, unknown>) => ws.send(JSON.stringify({ jsonrpc: '2.0', id, ...body }));
  wss.on('connection', ws => {
    sockets.push(ws);
    ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: {} } }));
    ws.on('message', raw => {
      const { id, method, params } = JSON.parse(raw.toString());
      calls.push({ method, params });
      const s = sessions.get(params?.session_id);
      if (method === 'session.list') return reply(ws, id, { result: { scope: 'live', sessions: [...sessions].map(([session_id, v]) => ({ session_id, id: session_id, source: v.source, started_at: v.started_at, title: v.title, running: v.running })) } });
      if (method === 'session.info') return reply(ws, id, { result: { source: s?.source, cwd: s?.cwd, launch_request: { skills: s?.skills } } });
      if (method === 'session.resume') return s ? reply(ws, id, { result: { session_id: params.session_id, subscription_id: `sub-${calls.length}`, running: s.running, execution_generation: s.generation, revision: s.revision, pending: [], info: { source: s.source, title: s.title, launch_request: { skills: s.skills } }, messages: s.messages ?? [], display_messages: s.messages ?? [] } }) : reply(ws, id, { error: { code: 4004, message: 'not_found' } });
      if (method === 'session.detach') return reply(ws, id, { result: {} });
      if (method === 'session.steer') {
        if (onSteer?.(ws)) return;
        return reply(ws, id, s?.running && params.execution_generation === s.generation ? { result: { status: 'queued', text: params.text } } : s?.running ? { error: { code: 4010, message: 'stale_generation' } } : { result: { status: 'rejected', delivered: false } });
      }
      if (method === 'prompt.submit') return reply(ws, id, { result: { admission_id: randomUUID().replaceAll('-', ''), status: 'queued' } });
      if (method === 'session.mutate' && params.operation === 'branch') {
        if (!s) return reply(ws, id, { error: { code: 4004, message: 'not_found' } });
        if (s.running) return reply(ws, id, { error: { code: 4009, message: 'session_busy' } });
        const branch = sid();
        sessions.set(branch, { ...s, title: params.payload?.title ?? '', started_at: Date.now() / 1000, revision: 0 });
        return reply(ws, id, { result: { session_id: params.session_id, operation: 'branch', branched_session_id: branch, copied_messages: (s.messages ?? []).length } });
      }
      reply(ws, id, { error: { code: -32601, message: 'method not found' } });
    });
  });
  const ready = new Promise<number>(resolve => wss.once('listening', () => resolve((wss.address() as { port: number }).port)));
  t.after(() => new Promise<void>(resolve => { for (const ws of wss.clients) ws.terminate(); wss.close(() => resolve()); }));
  return {
    sessions, calls, sockets,
    get attaches() { return attaches; },
    /** No gateway runs (yet): `hermes gateway attach --json` finds none. */
    set absent(value: boolean) { absent = value; },
    set onSteer(handler: ((ws: WebSocket) => boolean) | undefined) { onSteer = handler; },
    attach: async () => {
      attaches++;
      if (absent) throw new Error('Hermes gateway: gateway absent: not_running');
      const port = await ready;
      return { url: `ws://127.0.0.1:${port}/api/ws`, protocols: ['hermes-gateway-v1', `hermes-gateway-ticket.${randomUUID()}`], protocol: 'hermes-gateway-v1' };
    },
    emit(params: Record<string, unknown>) { for (const ws of wss.clients) ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'event', params })); },
  };
}

function adapter(t: TestContext, gateway: ReturnType<typeof fakeGateway>, session: Partial<AgentSession> = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hermes-'))), log: Record<string, unknown>[] = [];
  const a = new HermesAdapter({ root: dir, runDir: dir, cwd: dir, observation: '', agentArgs: [], instructions: 'fdc instructions', clean: String, log: event => { log.push(event); }, ...session }, { attach: gateway.attach, home: dir });
  const seen: { sessions: string[]; connection: boolean[]; observations: Observation[]; status: string[] } = { sessions: [], connection: [], observations: [], status: [] };
  a.on('session', id => seen.sessions.push(id));
  a.on('connection', ready => seen.connection.push(ready));
  a.observations.on('observation', observation => seen.observations.push(observation));
  a.observations.on('status', ({ state }) => seen.status.push(state));
  t.after(async () => { await a.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { a, dir, log, seen };
}
const fresh = (skills?: string[], more: Partial<FakeSession> = {}): FakeSession => ({ source: 'cli', started_at: Date.now() / 1000 + 1, running: false, generation: 0, revision: 0, title: '', skills, ...more });

test("a new session preloads fdc's skill, which carries the instructions; a resumed one, and one that reads no profile, start as they are", async t => {
  const gateway = fakeGateway(t);
  const { a, dir } = adapter(t, gateway, { agentArgs: ['--tui', '-m', 'sonnet'] });
  const launch = await a.launch();
  assert.equal(launch.command, 'hermes');
  assert.deepEqual(launch.args, ['--tui', '-m', 'sonnet', '--skills', SKILL_NAME]);
  const skill = path.join(dir, 'skills', SKILL_NAME, 'SKILL.md');
  assert.deepEqual(launch.files, { [SKILL_NAME]: skill });
  const text = fs.readFileSync(skill, 'utf8');
  assert.match(text, new RegExp(`^---\\nname: ${SKILL_NAME}\\ndescription: `));
  assert.ok(text.trimEnd().endsWith('fdc instructions'), 'the skill is the instructions, under its frontmatter');
  const earlier = sid();
  const resumed = adapter(t, gateway, { agentArgs: ['--resume', earlier] });
  assert.deepEqual(await resumed.a.launch(), { command: 'hermes', args: ['--resume', earlier], env: process.env.HERMES_HOME ? { HERMES_HOME: process.env.HERMES_HOME } : {}, files: {} }, 'Hermes refuses a resume that names other skills than the session started with');
  assert.ok(!fs.existsSync(path.join(resumed.dir, 'skills')), 'nothing is written for it');
  const safe = adapter(t, gateway, { agentArgs: ['--safe-mode', '-m', 'sonnet'] });
  assert.deepEqual((await safe.a.launch()).args, ['--safe-mode', '-m', 'sonnet'], 'Hermes refuses skills with a launch that reads no profile');
});

test("the companion follows the terminal's new session: the one started in this folder, since the command was, with the companion's skill", async t => {
  const gateway = fakeGateway(t);
  const older = sid(), script = sid(), elsewhere = sid(), plain = sid(), mine = sid();
  gateway.sessions.set(older, fresh([SKILL_NAME], { started_at: Date.now() / 1000 - 600, title: 'yesterday' }));
  const { a, seen } = adapter(t, gateway, { agentArgs: ['--tui'] });
  await a.launch();
  await until(() => gateway.calls.some(c => c.method === 'session.list'), 'the look before the terminal starts');
  // Opened meanwhile: a script's session, another fdc's in another folder, a session without the skill, and the terminal's.
  gateway.sessions.set(script, fresh([SKILL_NAME], { source: 'tool', cwd: a.session.cwd }));
  gateway.sessions.set(elsewhere, fresh([SKILL_NAME], { source: 'tui', cwd: os.tmpdir() }));
  gateway.sessions.set(plain, fresh(undefined, { source: 'tui', cwd: a.session.cwd }));
  await new Promise(r => setTimeout(r, 700));
  assert.deepEqual(seen.sessions, [], 'nothing is looked for before the terminal has started');
  a.started();
  gateway.sessions.set(mine, fresh([SKILL_NAME], { source: 'tui', cwd: a.session.cwd }));
  await until(() => seen.sessions.length, 'the session');
  assert.deepEqual(seen.sessions, [mine]);
  assert.deepEqual(seen.connection, [true], 'requests can reach it from now on');
});

test('the companion never starts the gateway: it waits for the one Hermes starts', async t => {
  const gateway = fakeGateway(t), mine = sid();
  gateway.absent = true;
  const { a, seen, log } = adapter(t, gateway);
  await a.launch();
  await until(() => gateway.attaches === 1, 'one look for a gateway');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(gateway.attaches, 1, 'not again until Hermes has been started');
  assert.ok(log.some(event => event.type === 'hermes.gateway_unavailable'));
  a.started();
  await until(() => gateway.attaches >= 2, 'another look, now that Hermes has been started');
  gateway.absent = false; gateway.sessions.set(mine, fresh([SKILL_NAME], { cwd: a.session.cwd }));
  await until(() => seen.sessions.length, 'the session');
  assert.deepEqual(seen.sessions, [mine]);
});

test('a resumed session named by its ID is followed at once, its earlier messages as history', async t => {
  const gateway = fakeGateway(t), id = sid();
  gateway.sessions.set(id, { source: 'cli', started_at: 1, running: false, generation: 4, revision: 7, title: 'parser', messages: [
    { role: 'user', content: 'Fix the parser' }, { role: 'assistant', content: [{ type: 'text', text: 'Fixed it.' }] }, { role: 'tool', tool_name: 'terminal', content: '{"output": "ok"}' }] });
  const { a, seen } = adapter(t, gateway, { agentArgs: ['--resume', id], sessionId: id });
  await a.launch();
  await until(() => seen.connection.length, 'the connection');
  assert.deepEqual(seen.sessions, [], 'the bridge knew the session already');
  // Followed before the terminal has started: its start changes nothing.
  a.started();
  await new Promise(r => setTimeout(r, 200));
  assert.equal(gateway.calls.filter(c => c.method === 'session.resume').length, 1, 'one subscription to it');
  assert.deepEqual(seen.connection, [true]);
  assert.deepEqual(a.history().map(o => [o.kind, o.name]), [['prompt', 'prompt'], ['text', 'message.interim'], ['tool', 'tool.complete']]);
  assert.deepEqual(seen.observations, [], 'history is never live context');
  assert.deepEqual(a.observations.conversation, [{ role: 'input', text: 'Fix the parser' }, { role: 'output', text: 'Fixed it.' }]);
  assert.equal(await a.sessionName(), 'parser');
});

async function following(t: TestContext, running = false) {
  const gateway = fakeGateway(t), id = sid();
  gateway.sessions.set(id, { source: 'tui', started_at: 1, running, generation: 2, revision: 3, title: '' });
  const run = adapter(t, gateway, { agentArgs: ['--resume', id], sessionId: id });
  await run.a.launch();
  await until(() => run.seen.connection.length, 'the connection');
  const at = (type: string, payload: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => gateway.emit({ type, session_id: id, payload, ...extra });
  return { ...run, gateway, id, at };
}

test("the gateway's events become observations: the turn's input, tool calls, a question, interim and final replies", async t => {
  const { a, seen, at, gateway } = await following(t);
  // The operator types: the gateway shows the input queued, then its turn starting.
  at('session.info', { pending: [{ admission_id: 'a1', status: 'queued', text: 'Run the tests' }] });
  at('message.start', {}, { admission_id: 'a1', execution_generation: 3 });
  at('message.delta', { text: 'Run' });
  at('reasoning.delta', { text: 'thinking' });
  at('tool.start', { tool_id: 'c1', name: 'terminal', tool_name: 'terminal', args: { command: 'npm test' } });
  at('approval.request', { prompt_id: 'p1', command: 'rm -rf build' });
  at('approval.settled', { prompt_id: 'p1' });
  at('tool.complete', { tool_id: 'c1', name: 'terminal', tool_name: 'terminal', args: { command: 'npm test' }, is_error: true, result: '{"exit_code": 1}' });
  at('message.interim', { text: 'One test fails.', already_streamed: true });
  at('message.complete', { text: 'Fixed the failing test.', content: 'Fixed the failing test.', status: 'complete', reasoning: 'private', usage: { total: 9 } });
  gateway.emit({ type: 'message.complete', session_id: sid(), payload: { text: 'another session', status: 'complete' } });
  await until(() => seen.observations.at(-1)?.name === 'message.complete', 'the turn end');
  // Streamed pieces of the reply and of its reasoning are left out, and so is another session's work.
  assert.deepEqual(seen.observations.map(o => [o.kind, o.name, o.state]), [
    ['prompt', 'prompt', 'working'], ['tool', 'tool.start', 'working'], ['attention', 'approval.request', 'needs_operator'], ['event', 'approval.settled', 'working'],
    ['tool_failure', 'tool.complete', 'working'], ['text', 'message.interim', 'working'], ['turn_end', 'message.complete', 'turn_finished']]);
  assert.equal(JSON.parse(seen.observations[0].text).text, 'Run the tests', 'the input the gateway showed queued, as its turn starts');
  assert.deepEqual(seen.status.slice(-1), ['idle']);
  assert.ok(seen.status.includes('needs_attention'), 'a question waits in the terminal');
  assert.equal(a.observations.generation, 3, 'the execution session.steer names');
  assert.deepEqual(a.observations.conversation, [{ role: 'input', text: 'Run the tests' }, { role: 'output', text: 'One test fails.Fixed the failing test.' }]);
  const use = a.observations.toolUse(seen.observations[4]);
  assert.deepEqual(use, { tool: 'terminal', input: { command: 'npm test' }, response: '{"exit_code": 1}' });
  const final: any = contextData(hermes, seen.observations[6]);
  assert.deepEqual(final, { type: 'message.complete', text: 'Fixed the failing test.', status: 'complete' }, 'the reply without its copy, reasoning or usage');
  const tool: any = contextData(hermes, seen.observations[1]);
  assert.deepEqual(tool, { type: 'tool.start', name: 'terminal', args: { command: 'npm test' } });
  assert.equal(hermes.toolCall!('tool.complete', contextData(hermes, seen.observations[4])), 'terminal');
});

test('a failed turn shows as failed', async t => {
  const { seen, at } = await following(t);
  at('message.start', {}, { execution_generation: 3 });
  at('message.complete', { text: '', status: 'error', error: 'provider unavailable' });
  await until(() => seen.observations.length === 1, 'the turn end');
  assert.deepEqual([seen.observations[0].kind, seen.observations[0].state], ['turn_failed', 'failed']);
  assert.equal(seen.status.at(-1), 'failed');
});

test('a request steers the running turn, and starts one when no turn takes it; it is admitted once, by its ID', async t => {
  const { a, at, gateway, id } = await following(t);
  const request = { id: randomUUID(), content: 'Also check the docs.' };
  // Idle: a new turn.
  assert.deepEqual(await a.deliver(request), { state: 'sent' });
  assert.deepEqual(gateway.calls.filter(c => c.method === 'prompt.submit').map(c => c.params), [{ session_id: id, input_id: request.id, text: turnText(request) }]);
  // A turn runs: a steer into it, naming its execution.
  gateway.sessions.get(id)!.running = true; gateway.sessions.get(id)!.generation = 5;
  at('message.start', {}, { execution_generation: 5 });
  await until(() => a.observations.running, 'the running turn');
  assert.equal(a.forkable(), false, 'Hermes branches a session only between turns');
  const steered = { id: randomUUID(), content: 'Use the new API.' };
  assert.deepEqual(await a.deliver(steered), { state: 'sent' });
  assert.deepEqual(gateway.calls.filter(c => c.method === 'session.steer').map(c => c.params), [{ session_id: id, text: turnText(steered), execution_generation: 5 }]);
  assert.equal(gateway.calls.filter(c => c.method === 'prompt.submit').length, 1, 'a steer that was taken is not submitted too');
  // The turn ended before the steer reached it (Hermes answers that nothing was delivered): the request starts the next one.
  gateway.sessions.get(id)!.running = false;
  const late = { id: randomUUID(), content: 'And run them.' };
  assert.deepEqual(await a.deliver(late), { state: 'sent' });
  assert.equal(gateway.calls.filter(c => c.method === 'prompt.submit').at(-1)!.params.input_id, late.id);
  // Another turn began meanwhile (Hermes refuses the steer for the one that ended): the same.
  gateway.sessions.get(id)!.running = true; gateway.sessions.get(id)!.generation = 6;
  const stale = { id: randomUUID(), content: 'Then commit.' };
  assert.deepEqual(await a.deliver(stale), { state: 'sent' });
  assert.equal(gateway.calls.filter(c => c.method === 'prompt.submit').at(-1)!.params.input_id, stale.id);
  at('session.info', { pending: [], running: false });
  await until(() => !a.observations.running, 'the turn over');
  assert.equal(a.forkable(), true);
});

test('a steer with no answer is uncertain, and never followed by a second request', async t => {
  const { a, at, gateway, id } = await following(t);
  gateway.sessions.get(id)!.running = true;
  at('message.start', {}, { execution_generation: 2 });
  await until(() => a.observations.running, 'the running turn');
  gateway.onSteer = ws => { ws.terminate(); return true; };
  const result = await a.deliver({ id: randomUUID(), content: 'Stop after this.' });
  assert.equal(result.state, 'uncertain');
  assert.equal(gateway.calls.filter(c => c.method === 'prompt.submit').length, 0);
});

test('a lost connection is made again with a new ticket, and the same session followed, without its history twice', async t => {
  const gateway = fakeGateway(t), id = sid();
  gateway.sessions.set(id, { source: 'cli', started_at: 1, running: false, generation: 1, revision: 1, title: '', messages: [{ role: 'user', content: 'Hello' }] });
  const { a, seen } = adapter(t, gateway, { agentArgs: ['--resume', id], sessionId: id });
  await a.launch(); a.started();
  await until(() => seen.connection.length === 1, 'the connection');
  for (const ws of gateway.sockets) ws.terminate();
  await until(() => seen.connection.length === 3, 'the lost connection, then the new one');
  assert.deepEqual(seen.connection, [true, false, true]);
  assert.equal(gateway.attaches, 2, 'a ticket for each connection');
  assert.equal(a.history().length, 1, 'its earlier messages once');
});

test("a fork is Hermes's own branch of the idle session, named, and opened in its window by its ID; a session at work isn't branched", async t => {
  const gateway = fakeGateway(t), main = sid();
  gateway.sessions.set(main, { source: 'cli', started_at: 1, running: false, generation: 6, revision: 9, title: 'parser', skills: [SKILL_NAME], messages: [{ role: 'user', content: 'Fix the parser' }] });
  const fork = adapter(t, gateway, { agentArgs: ['-p', 'work', '--tui', '-m', 'sonnet'], forkOf: main, name: 'parser-fork-1122-0930' });
  const launch = await fork.a.launch();
  const branched = gateway.calls.find(c => c.method === 'session.mutate')!;
  assert.deepEqual({ ...branched.params, request_id: undefined }, { session_id: main, operation: 'branch', payload: { title: 'parser-fork-1122-0930' }, request_id: undefined, expected_revision: 9, expected_generation: 6 });
  const id = fork.seen.sessions[0];
  assert.ok(id && id !== main && gateway.sessions.has(id), 'the fork follows the branch');
  assert.deepEqual(fork.seen.connection, [true], 'requests can reach it before its window is up');
  assert.deepEqual(launch.args, ['--resume', id, '--profile', 'work', '--tui']);
  assert.deepEqual(launch.files, {}, 'the branch keeps the skill its session started with');
  assert.deepEqual(fork.a.history().map(o => o.name), ['prompt'], 'the conversation it continues is history');
  await until(() => gateway.calls.some(c => c.method === 'session.detach' && c.params.session_id === main && typeof c.params.subscription_id === 'string'), "the main session is not the fork's to follow");
  assert.equal(await fork.a.sessionName(), 'parser-fork-1122-0930');
  gateway.sessions.get(main)!.running = true;
  const busy = adapter(t, gateway, { forkOf: main, name: 'x' });
  await assert.rejects(busy.a.launch(), /only between turns/);
});

test("the session's name follows a rename", async t => {
  const { a, at } = await following(t);
  assert.equal(await a.sessionName(), undefined);
  at('session.updated', { operation: 'rename', title: 'release prep' });
  await until(() => a.observations.title, 'the title');
  assert.equal(await a.sessionName(), 'release prep');
});

test("while Hermes works, the words that would open a fork go to its session: forks open only between its turns", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hermes-bridge-'));
  const saved = process.env.HERMES_HOME; process.env.HERMES_HOME = root;
  const id = sid();
  const harness = await new Harness({ agent: hermes, root, runDir: path.join(root, 'run'), cwd: root, sessionId: id, agentArgs: ['--resume', id], apiKey: 'unused-test-key' }).start();
  t.after(async () => { await harness.close(); if (saved === undefined) delete process.env.HERMES_HOME; else process.env.HERMES_HOME = saved; fs.rmSync(root, { recursive: true, force: true }); });
  const observer = (harness.adapter as HermesAdapter).observations;
  observer.observe('prompt', { text: 'Fix the parser' });
  observer.running = true;
  assert.equal(harness.forks.possible, false);
  observer.running = false;
  assert.equal(harness.forks.possible, true);
});
