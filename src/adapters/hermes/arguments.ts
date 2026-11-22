import type { AgentArguments } from '../../core/adapter.ts';

// Reads Hermes's own command line, unchanged: whether it opens an interactive session, which session, and which
// options would stop the companion from working.

// Options that take one value, so that a value is never mistaken for a subcommand.
const ONE_VALUE = new Set(['-p', '--profile', '--usage-file', '--cpu-profile', '-m', '--model', '--provider', '--reasoning', '-t', '--toolsets',
  '-r', '--resume', '--in', '-s', '--skills', '-q', '--query', '--query-file', '--image', '--base-url', '--api-key', '--format', '--max-turns',
  '--run-budget', '--source']);
// A session's ID as Hermes prints it ("Resume this session with: hermes --resume local-…").
const SESSION_ID = /^local-[0-9a-f]{64}$/;
// Hermes names the session it opens to no one outside, and a session it brings back for any lookup looks like one just
// resumed: a resume by name or recency can't be followed, and following the wrong session would send requests there.
const BY_ID = 'the companion can only follow a session it can name. Resume by ID: fdc hermes --resume local-… (Hermes prints the ID as it exits, and `hermes sessions list` shows them).';
// What only changes how the terminal looks, and the profile, whose gateway holds the session: all a fork's window keeps.
const VIEW = new Set(['--tui', '--cli', '--native', '--tui-native', '--dev']);

export class ArgumentConflict extends Error {}

const split = (arg: string): [string, string | undefined] => arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];

export function readHermesArgs(args: readonly string[]): AgentArguments {
  const direct = { direct: true, resume: false, assignSession: false };
  let resume = false, sessionId: string | undefined, command: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    // Subcommands other than chat (sessions, config, gateway, model…) open no session: they run without the companion.
    if (!arg.startsWith('-')) { if (command === undefined) { command = arg; if (arg !== 'chat') return direct; } continue; }
    const [name, inline] = split(arg);
    if (['-h', '--help', '-V', '--version'].includes(name)) return direct;
    if (name === '-z' || name === '--oneshot') throw new ArgumentConflict(`${name} answers once and exits: there is no interactive session to talk to. Run hermes ${name} on its own.`);
    if (name === '-Q' || name === '--quiet') throw new ArgumentConflict(`${name} prints one reply and exits: there is no interactive session to talk to. Run it on its own.`);
    if (name === '--format') throw new ArgumentConflict('--format is for scripts reading one reply: there is no interactive session to talk to. Run it on its own.');
    if (name === '-c' || name === '--continue') throw new ArgumentConflict(`${name} continues a session Hermes picks, by its name or as the latest: ${BY_ID}`);
    const value = inline ?? (ONE_VALUE.has(name) ? args[++i] : undefined);
    if (name === '-r' || name === '--resume') {
      if (!value || !SESSION_ID.test(value)) throw new ArgumentConflict(`${name} ${value ?? ''} names a session by its title, as the latest or by part of its ID, which Hermes resolves itself: ${BY_ID}`.replace('  ', ' '));
      resume = true; sessionId = value;
    }
  }
  // Hermes names a new session; the companion finds it on the gateway as the terminal opens it.
  return { direct: false, resume, sessionId, assignSession: false };
}

/** A launch that reads no profile (--safe-mode, --ignore-user-config): Hermes refuses to preload skills with it. */
export const readsNoProfile = (args: readonly string[]) => args.some(arg => arg === '--safe-mode' || arg === '--ignore-user-config');
/** The command names the folder the session works in (--in): not the one fdc runs in, then. */
export const namesFolder = (args: readonly string[]) => args.some(arg => arg === '--in' || arg.startsWith('--in='));

/** The profile the command names (-p, --profile: Hermes reads it before anything else), for Hermes's other commands. */
export function profileArgs(args: readonly string[]): string[] {
  for (let i = 0; i < args.length; i++) {
    const [name, inline] = split(args[i]);
    if (name === '-p' || name === '--profile') { const value = inline ?? args[i + 1]; return value === undefined ? [] : ['--profile', value]; }
    if (args[i].startsWith('-') && inline === undefined && ONE_VALUE.has(name)) i++;
  }
  return [];
}

/**
 * The operator's options for a fork's window (forks.ts): the profile and how the terminal looks. A fork is Hermes's own
 * branch of the session, which keeps the options the session was started with (Hermes refuses a resume that changes
 * them), and the window resumes it by its ID.
 */
export function hermesForkArgs(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [name, inline] = split(args[i]);
    if (!args[i].startsWith('-')) continue;
    const value = inline === undefined && ONE_VALUE.has(name) ? args[++i] : undefined;
    if (name === '-p' || name === '--profile') out.push('--profile', inline ?? value ?? '');
    else if (VIEW.has(name)) out.push(name);
  }
  return out;
}
