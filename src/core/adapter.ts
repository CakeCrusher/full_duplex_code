// The contract between the core and a coding agent. The core never names an
// agent: its events, launch flags, delivery and wording all come through here.
import type { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { AgentObserver } from './agent-observer.ts';

/** Wording and capabilities the core uses for this agent. */
export interface AgentProfile {
  /** Command name, and the prefix of the turn-state key in context records (`<id>_turn_state`). */
  id: string;
  /** Short name used in sentences: "Refer to that agent as <name>." */
  name: string;
  /** Product name: "Your request has been sent to <product>." */
  product: string;
  /** The event that ends the agent's turn. */
  turnEnd: string;
  /** The event that records a prompt the agent received. */
  promptEvent: string;
  /** Assistant text arrives while a turn runs, not only when it ends. */
  streamsMessages: boolean;
  /** A request can reach the agent during a running turn. */
  canSteer: boolean;
  /** One observed event, and several: "every <name> <eventWord>", "<name> <eventsWord>". */
  eventWord: string;
  eventsWord: string;
  /** How requests reach the agent: "Delivered to <transport>". */
  transport: string;
  /** How the agent sees a voice request, in its instructions: "<requests> are transcribed requests from the user". */
  requests: string;
  /** The message a request becomes on the way: "<Wire> JSON" in the request inspector. */
  wire: string;
}

/** What an observation is, in terms every agent shares. The feed decides by kind. */
export type ObservationKind =
  | 'prompt'          // a prompt the agent received
  | 'text'            // conversation text, from the agent or the operator
  | 'tool'            // a tool call or its result
  | 'tool_failure'    // a failed tool call
  | 'attention'       // an approval, question or denial involving the operator
  | 'turn_end'        // the agent finished its response
  | 'turn_failed'     // the turn ended in an error
  | 'task_completed'  // a tracked task was completed
  | 'session_end'     // the agent session ended
  | 'event';          // anything else

/** The agent's turn as recorded in context sent to Live. */
export type TurnState = 'unknown' | 'working' | 'turn_finished' | 'needs_operator' | 'failed' | 'exited';

/** The agent's state as shown to the operator. */
export type AgentState = 'starting' | 'idle' | 'working' | 'needs_attention' | 'failed' | 'exited';

/** One observed agent event, in the format shared by all adapters. */
export interface Observation {
  kind: ObservationKind;
  /** The agent's own name for the event. */
  name: string;
  /** The complete event as redacted JSON: the record Live context is made from. */
  text: string;
  /** The same event, parsed. */
  raw: Record<string, any>;
  at: number;
  /** The agent's turn state after this event. */
  state: TurnState;
  /** A subagent's own work (its start and finish are not): it never reaches GPT Live or Jev, only the main thread's work does. */
  child: boolean;
}

/**
 * One row of the table that decides what of an agent's events reaches Live: remove
 * an event or keys (never sent), or truncate them to a number of characters, cut
 * from the middle (1200 keeps the first and last 600; 0 keeps only an omission
 * marker). The core applies the rows in order; anything no row names is sent as it is.
 */
export type ContextRule = {
  /** The event, by the name the observer gives it (`Observation.name`); every event when absent. */
  event?: string;
  /** Only events whose fields, by dotted path, have these values, such as `{ tool_name: 'Edit' }` or `{ 'message.role': 'user' }`. */
  where?: Record<string, string>;
  /** Dotted paths into the event, stepping through every item of a list on the way; the whole event when absent. */
  key?: string | readonly string[];
} & ({ remove: true } | { truncate: number });

/** A spoken request on its way to the agent. */
export interface VoiceRequest {
  id: string;
  content: string;
  delegationId?: string | null;
  voiceSessionId?: string;
  queuedAt?: number;
  /** The operator's own words in it: what the voice is told was sent (prompts.ts, sentWords). The voice companion's, when what it said sent the request (own). */
  said?: string; own?: boolean;
  /** It can wait for the end of the turn the agent is running: fdc holds it until then (outbox.ts). Otherwise it is steered into the turn. */
  followUp?: boolean;
  /** The session it goes to: the one in focus when it was sent (forks.ts). */
  target?: Target;
}

/** How far a delivery got. */
export type DeliveryResult = { state: 'sent' } | { state: 'uncertain'; error: Error };

/** A prompt the agent received that carries a voice request. */
export interface ReceivedRequest {
  id: string;
  /** The request text inside the agent's envelope, when it can be separated. */
  content?: string;
}

/** What the agent's own command line says about the session it opens. */
export interface AgentArguments {
  /** Not a session (help, version, a subcommand): run the command without the companion. */
  direct: boolean;
  /** The session's ID, when the command names it. */
  sessionId?: string;
  /** The command continues an earlier conversation. */
  resume: boolean;
  /** Nothing in the command selects a session: the launcher assigns a new session ID. */
  assignSession: boolean;
}

/** Everything the core knows about one kind of agent before a session exists. */
export interface AgentDefinition {
  /** It can fork a session into a new one that continues it (forks.ts): a tangent then goes to the fork. */
  canFork?: boolean;
  profile: AgentProfile;
  /** What of its events reaches Live: see ContextRule. */
  context: readonly ContextRule[];
  /** Reads the agent's own arguments. Throws, with the reason, when one would stop the companion from working. */
  readArgs(args: readonly string[]): AgentArguments;
  /** Ways to observe assistant text that `--observe` can choose, default first; none if there is no choice. */
  observationModes: readonly string[];
  /** Finds the voice request inside a prompt the agent received, if there is one. */
  receivedRequest(prompt: string): ReceivedRequest | undefined;
  /** The tool whose call an event reports finished (by event name and the event's context data), so a burst of tool work can be summed up by tool. */
  toolCall?(event: string, data: any): string | undefined;
  /**
   * What the agent's command hook answers for an event that delivers a voice request this bridge
   * sent (`delivered` checks a request ID): how this agent is told the request is the operator's
   * own speech, as `note`. Claude labels channel messages as external input and often declines
   * them mid-turn without it. Undefined: the hook answers nothing.
   */
  vouch?(event: Record<string, any>, delivered: (id: string) => boolean, note: string): unknown;
  /**
   * What the agent's command hook answers for an event to give the agent fdc's instructions (`AgentSession.instructions`),
   * for an agent whose system prompt they can reach only that way (Codex: its SessionStart hook, at startup, on resume and
   * after compaction). Undefined, for this event or this agent: the hook answers nothing, and the instructions reach the
   * agent through its launch.
   */
  instruct?(event: Record<string, any>, instructions: string): unknown;
  /**
   * A one-off, non-interactive run of this agent with no tools and no saved session, for a short
   * piece of writing (a learned instruction): the command, its arguments, and how the prompt goes
   * in and the reply comes out. `outputFile` is a path the agent may write its reply to.
   */
  ask?(prompt: string, outputFile: string): { command: string; args: string[]; stdin?: string; output?: 'stdout' | 'file'; /** Where it runs, if not in the operator's project. */ cwd?: string };
  /** The exact message deliver() sends for a request, shown in the request inspector. */
  wire(request: VoiceRequest): unknown;
  create(session: AgentSession): AgentAdapter;
  /** Checks the agent's local prerequisites for `npm run doctor`, without API spending. */
  doctor(): { report: Record<string, unknown>; ok: boolean };
  /** For the launcher's help: example command lines after `fdc`, and a note on running this agent. */
  usage: { examples: string[]; notes: string };
}

/** What the bridge gives an adapter for one agent session. */
/** Where a request goes: the main session, or the fork open for a tangent (forks.ts). */
export type Target = 'main' | 'fork';
export interface AgentSession {
  root: string;
  runDir: string;
  cwd: string;
  /** The session's ID; when unknown, the adapter learns it from the agent's first event. */
  sessionId?: string;
  /** How assistant text is observed, for agents that offer a choice. */
  observation: string;
  /** The agent's own command-line arguments, passed through unchanged. */
  agentArgs: string[];
  /**
   * fdc's instructions to the agent (prompts.ts, agentInstructions): how voice requests reach it and how to make a page the
   * voice can present. Every adapter puts them in the agent's system prompt, by the least invasive way the agent offers, for a
   * session fdc starts, one it resumes and one it never started alike: through its launch, or its hook (`instruct`).
   */
  instructions: string;
  clean: (text: string) => string;
  log: (event: Record<string, unknown>) => void;
  /** This session is a fork of that one (its ID), opened in its own window for a tangent (forks.ts). */
  forkOf?: string;
  /**
   * The name this session is to have in the agent's own list of sessions: a fork's, after the session it forks
   * (forks.ts, forkName). Each adapter gives it the agent's own way.
   */
  name?: string;
  /** The script a fork's window runs (window.ts): what the adapter keeps running for that window ends with it. */
  window?: string;
  /** Where this session's hooks and sockets are served on the bridge, before their paths: '' for the main session, '/fork/<n>' for the run's nth fork. */
  prefix?: string;
}

/** The agent's own command, ready to run, and the files written for it. */
export interface AgentLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
  files: Record<string, string>;
  /**
   * Words of a prompt the agent shows in its terminal as it starts and waits at for Enter. In a window fdc opens (a
   * fork's, window.ts) fdc answers it: the operator is not at that window, and the session would wait for them.
   */
  confirm?: string;
}

/** A local WebSocket route an adapter serves on the bridge, authenticated with the agent token. */
export interface AgentSocket {
  /** Whether another connection can be accepted now. */
  available(): boolean;
  attach(ws: WebSocket): void;
}

/**
 * One agent session, as the core uses it. Emits:
 * - `session` (id) when an unknown session ID is learned from the agent;
 * - `connection` (ready: boolean) when requests can, or can no longer, be delivered;
 * - `delivery` ({ id, state }) when a request reported uncertain is confirmed later;
 * - `update` after any change the status display should reflect;
 * - `fault` (error).
 */
export interface AgentAdapter extends EventEmitter {
  readonly profile: AgentProfile;
  /** Prepares what the agent needs (configuration, helper processes) and returns its command. Throws, with the reason, when the agent cannot run with the companion. */
  launch(connection: { baseUrl: string; token: string }): AgentLaunch | Promise<AgentLaunch>;
  /** The observer: every agent event as a shared Observation, plus conversation and state. */
  readonly observations: AgentObserver;
  /** Sends one request and resolves with how far it got. */
  deliver(request: VoiceRequest): Promise<DeliveryResult>;
  /**
   * What the agent's command hook answers for one of this session's events, when the adapter itself has something to
   * say (Antigravity: the requests waiting, added before its next model call). Undefined: the definition's `vouch` and
   * `instruct` decide, as for every agent.
   */
  answer?(event: Record<string, any>): unknown;
  /**
   * The launcher started the agent's command in the operator's terminal. An adapter that finds the terminal's session
   * where the agent keeps its sessions looks from here (Hermes: on its gateway).
   */
  started?(): void;
  /**
   * Whether the session can be forked at this moment, for an agent that can't always (Hermes branches a session only
   * between turns): while it can't, words that would open a fork go to the session itself. Absent: whenever `canFork`.
   */
  forkable?(): boolean;
  /** Observations so far, oldest first, including any restored from a resumed session. */
  history(): readonly Observation[];
  /**
   * The session's name in the agent's own list of sessions (the operator's, or one the agent made up for it), if it has
   * one: its fork is named after it (forks.ts). Each adapter reads it the agent's own way.
   */
  sessionName?(): Promise<string | undefined>;
  readonly sockets: Readonly<Record<string, AgentSocket>>;
  /** Stops delivering and observing, and anything launch() started. */
  close(): void | Promise<void>;
}
