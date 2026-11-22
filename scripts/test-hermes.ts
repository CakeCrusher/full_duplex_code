import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as pty from 'node-pty';
import { voiceRequest } from '../src/core/prompts.ts';
import { ObservationProjector } from '../src/core/observation-feed.ts';
import { hermes } from '../src/adapters/hermes/index.ts';
import { turnText } from '../src/adapters/hermes/message.ts';
import { SKILL_NAME } from '../src/adapters/hermes/skill.ts';
import { startHermesTestHarness, until, delay } from './test-support.ts';

// Real Hermes in a terminal, followed on its gateway, without GPT Live: a request as its first turn, a second one steered
// into a running turn, a fork between turns (which knows the session's history) and none while it works, then the session
// resumed, ready with its conversation as history. Spends a little of the model Hermes is set up with, and no GPT Live.
// The hermes on the PATH runs, with the Hermes home of the environment: give it one apart from your own, e.g.
//   HERMES_HOME=/path/to/a/test/home PATH=/path/to/hermes/bin:$PATH node scripts/test-hermes.ts
const evidence: Record<string, any> = { passed: false };
type Test = Awaited<ReturnType<typeof startHermesTestHarness>>;
const events = (test: Test) => fs.readFileSync(path.join(test.runDir, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const hooks = (test: Test, name: string, fork = false) => events(test).filter(e => e.type === 'agent.hook' && e.name === name && Boolean(e.fork) === fork);
const replies = (test: Test, fork = false) => hooks(test, 'message.complete', fork).map(e => String(e.payload?.text ?? ''));
const request = (text: string) => ({ id: randomUUID(), content: voiceRequest([{ role: 'operator', text }]) });

async function deliver(test: Test, text: string, via: 'prompt.submit' | 'session.steer') {
  const sent = request(text);
  test.harness.deliver(sent);
  const entry = test.harness.outbox.get(sent.id)!;
  await until(() => entry.state === 'sent', { label: 'request delivered', timeout: 20000 });
  const delivery = events(test).findLast(e => e.type === 'hermes.delivery' && e.id === sent.id);
  assert.equal(delivery?.via, via, `delivered through ${via}`);
  const input = await until(() => events(test).find(e => e.type === 'agent.input' && e.text === turnText(sent)), { label: 'Hermes took the request', timeout: 30000 });
  return { sent, input };
}
const turns = (test: Test, count: number, fork = false) => until(() => hooks(test, 'message.complete', fork).length >= count, { label: `turn ${count} over`, timeout: 180000 });

let test: Test | undefined, fork: pty.IPty | undefined;
try {
  test = await startHermesTestHarness('hermes-start');
  const { harness } = test;
  assert.equal(harness.observer.state, 'idle');
  const sessionId = harness.sessionId!;
  assert.ok(sessionId, 'the session is known before anything is typed');
  const attached = events(test).find(e => e.type === 'hermes.attached');
  assert.ok(attached.skills?.includes(SKILL_NAME), "the session preloads fdc's skill");

  // 1. A request while Hermes is idle starts its first turn.
  const first = await deliver(test, 'Create a file named hello.txt containing just the word hello, then reply DONE.', 'prompt.submit');
  await turns(test, 1);
  assert.match(fs.readFileSync(path.join(test.cwd, 'hello.txt'), 'utf8'), /hello/i);
  assert.match(replies(test).at(-1)!, /DONE/);
  assert.equal(harness.observer.state, 'idle');
  await until(() => harness.timeline.requests.get(first.sent.id)?.state === 'observed', { label: 'the timeline matched the request', timeout: 10000 });
  // Told who is speaking by fdc's instructions, which its skill carries.
  await deliver(test, 'What is the name of the voice tool whose transcribed requests reach you in this session? Answer with its name only.', 'prompt.submit');
  await turns(test, 2);
  evidence.knowsFdc = replies(test).at(-1);
  assert.match(replies(test).at(-1)!, /full.?duplex|fdc/i, "fdc's instructions are in its prompt");

  // 2. A request while a command runs is steered into that turn: one turn, one reply. No fork can open meanwhile.
  await deliver(test, 'Use your terminal tool to run exactly: sleep 8 && echo first. Then reply with what it printed.', 'prompt.submit');
  await until(() => hooks(test!, 'tool.start').find(e => String(e.payload?.args?.command).includes('sleep 8')), { label: 'the long command started', timeout: 60000 });
  assert.equal(harness.forks.possible, false, 'Hermes branches a session only between turns');
  const starts = hooks(test, 'message.start').length;
  await deliver(test, 'Also end your reply with the word STEERED.', 'session.steer');
  await turns(test, 3);
  assert.equal(hooks(test, 'message.start').length, starts, 'the steer joined the running turn instead of starting another');
  assert.match(replies(test).at(-1)!, /first[\s\S]*STEERED/);

  // What reaches GPT Live from all of it.
  const projector = new ObservationProjector(hermes);
  const sent = harness.observer.observations.map(o => projector.project(o)).filter(Boolean);
  const context = sent.map(p => p!.text).join('\n');
  for (const field of ['"reasoning"', '"usage"', 'tool_call_id', 'admission_id', 'persisted_turn', 'inline_diff']) assert.ok(!context.includes(field), `${field} never reaches GPT Live`);
  Object.assign(evidence, { sessionId, observed: harness.observer.observations.length, sent: sent.length, contextChars: context.length, largest: Math.max(...sent.map(p => p!.tokens)), replies: replies(test) });

  // 3. A fork between turns: Hermes's own branch of the session, in a terminal of its own here instead of a window.
  await until(() => harness.forks.possible, { label: 'a fork possible once the turn is over', timeout: 15000 });
  harness.forks.open = script => {
    const env: Record<string, string> = { ...process.env as Record<string, string>, TERM: 'xterm-256color' }; delete env.OPENAI_API_KEY;
    const term = fork = pty.spawn('/bin/sh', [script], { name: 'xterm-256color', cols: 140, rows: 45, cwd: test!.cwd, env });
    term.onData(data => fs.appendFileSync(path.join(harness.runDir, 'fork-terminal.log'), data));
    return 'test terminal';
  };
  const openedAt = Date.now();
  evidence.forkTold = await harness.forks.start('By the way, a question aside.');
  assert.equal(harness.forks.focus, 'fork', String(evidence.forkTold));
  await until(() => harness.forks.ready, { label: "the fork's session followed", timeout: 30000 });
  evidence.forkReadyAfterMs = Date.now() - openedAt;
  const forked = events(test).find(e => e.type === 'hermes.forked');
  assert.ok(forked.sessionId && forked.sessionId !== sessionId, 'the fork is a session of its own');
  evidence.forkName = await harness.forks.adapter!.sessionName?.();
  const aside = request('Which file did you create first in this session? Reply with just its name.');
  harness.deliver(aside);
  await until(() => events(test!).find(e => e.type === 'agent.input' && e.fork && String(e.text).includes(aside.id)), { label: 'the question reached the fork', timeout: 30000 });
  await turns(test, 1, true);
  assert.match(replies(test, true).at(-1)!, /hello\.txt/, "the fork knows the main session's history");
  assert.equal(hooks(test, 'message.start').length, starts, 'the main session got none of it');
  evidence.forkReply = replies(test, true).at(-1);
  await until(() => fork !== undefined, { label: "the fork's terminal", timeout: 10000 });
  evidence.back = harness.forks.back('the question is settled');
  assert.equal(harness.forks.focus, 'main');
  await deliver(test, 'Reply with just the word BACK.', 'prompt.submit');
  await turns(test, 4);
  assert.match(replies(test).at(-1)!, /BACK/);
  const { cwd } = test;
  fork?.kill('SIGHUP');
  await test.close(); test = undefined;

  // 4. The same session resumed by its ID: ready with its conversation as history.
  test = await startHermesTestHarness('hermes-resume', { args: ['--resume', sessionId], cwd });
  assert.equal(test.harness.sessionId, sessionId, 'the resumed session, not a new one');
  const history = test.harness.observer.conversation.map(turn => turn.text).join('\n');
  assert.match(history, /hello\.txt/, 'the earlier conversation is history before anything is typed');
  await deliver(test, 'Reply with just the word RESUMED.', 'prompt.submit');
  await turns(test, 1);
  assert.match(replies(test).at(-1)!, /RESUMED/);
  Object.assign(evidence, { passed: true, resumed: { sessionId: test.harness.sessionId, history: test.harness.observer.conversation.length, reply: replies(test).at(-1) } });
  console.log('\nHERMES START, STEER, FORK AND RESUME PASSED');
} catch (error) { evidence.error = (error as Error).message; process.exitCode = 1; }
finally {
  const runDir = test?.runDir;
  fork?.kill('SIGHUP');
  if (test) await test.close();
  if (runDir) fs.writeFileSync(path.join(runDir, 'assertions.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  await delay(300);
  process.exit(process.exitCode ?? 0);
}
