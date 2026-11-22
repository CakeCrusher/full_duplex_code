import type { ContextRule } from '../../core/adapter.ts';

// What of Hermes's events reaches GPT Live. The observer keeps only the gateway events that say what Hermes did (not the
// streamed pieces of text and reasoning, usage, or listings changed elsewhere), each as its payload with its type;
// anything not listed here is sent as it is, and image bytes are omitted by the core.
export const hermesContext: ContextRule[] = [
  // Identifiers the gateway correlates by, not part of what Hermes did.
  { key: ['tool_id', 'tool_call_id', 'admission_id', 'prompt_id', 'turn_id', 'segment', 'session_id', 'stored_session_id', 'branched_session_id', 'revision', 'execution_generation', 'source'], remove: true },
  // A question waiting in the terminal: what it asks, not the ways to answer it there.
  { event: 'approval.request', key: ['choices', 'timeout_s'], remove: true },
  { event: 'clarify.request', key: 'timeout_s', remove: true },
  // A reply's bookkeeping: a second copy of its text, its private reasoning, usage and billing, the stored turn's receipt.
  { event: 'message.complete', key: ['content', 'rendered', 'reasoning', 'usage', 'billing', 'persisted_turn', 'response_previewed', 'response_reused',
    'response_transformed', 'error_surface', 'outcome', 'paused', 'recoverable'], remove: true },
  { event: 'message.interim', key: 'already_streamed', remove: true },
  // A tool call names its tool twice and shows its arguments three ways; its end repeats them.
  // Its start also previews them in a line (`context`), and its end shows an edit as a colored diff of what its start asked.
  { event: 'tool.start', key: ['tool_name', 'context', 'args_text', 'preview', 'labels'], remove: true },
  { event: 'tool.complete', key: ['tool_name', 'args', 'context', 'labels', 'result_text', 'inline_diff', 'image_path', 'todos', 'revision'], remove: true },
  // The whole file being written, an edit's texts, and a tool's output.
  { event: 'tool.start', where: { name: 'write_file' }, key: 'args.content', truncate: 1200 },
  { event: 'tool.start', where: { name: 'patch' }, key: 'args', truncate: 1500 },
  { event: 'tool.complete', key: 'result', truncate: 1200 },
  // A subagent's work in progress: its start and its summary at the end are the main thread's news.
  { event: 'subagent.complete', key: 'tool_call_history', remove: true },
];
