import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { WebSocket } from 'ws';
import { resolveCommand } from '../../core/command.ts';

// A client of the Hermes gateway: the local daemon that owns Hermes sessions. The operator's terminal is one viewer of a
// session there and the companion another (Hermes documents this for clients with their own interface: "Programmatic
// integration", TUI gateway JSON-RPC). `hermes gateway attach --json` finds the profile's gateway and mints a ticket for
// one WebSocket, single use and valid 30 seconds; every connection takes a new one. Without --start it never starts a
// gateway: Hermes's own terminal does. The ticket travels as a WebSocket subprotocol and is never logged. Emits `event`
// (an event notification's params), `request` (a question to the session's viewers: its method and session), `close`
// (the connection was lost) and `fault`.

/** A JSON-RPC reply; an error with code -1 is the client's own: no answer came (a timeout, or the connection closed). */
export interface RpcReply { result?: any; error?: { code?: number; message: string; data?: unknown } }
/** Where to connect, from `hermes gateway attach --json`. */
export interface Attachment { url: string; protocols: string[]; protocol: string }

/** Runs `hermes gateway attach --json` for the profile: where its gateway listens, with a ticket; rejects, with Hermes's reason, when none runs. */
export function attachGateway(profile: readonly string[], env: NodeJS.ProcessEnv): Promise<Attachment> {
  const found = resolveCommand('hermes');
  if (!found) return Promise.reject(new Error('Hermes is not installed or not on PATH.'));
  return new Promise((resolve, reject) => {
    execFile(found.command, [...found.args, ...profile, 'gateway', 'attach', '--json'], { env, timeout: 90000, maxBuffer: 1 << 20 }, (error, stdout) => {
      // Its one JSON line carries the ticket: read here, never logged.
      let reply: any; try { reply = JSON.parse(String(stdout).trim().split('\n').at(-1) ?? ''); } catch {}
      if (typeof reply?.url === 'string' && Array.isArray(reply.protocols)) return resolve({ url: reply.url, protocols: reply.protocols, protocol: reply.protocol ?? reply.protocols[0] });
      // Without a gateway to attach, the line says why (`gateway <state>: <reason>`), as Hermes shows it.
      reject(new Error(`Hermes gateway: ${typeof reply?.message === 'string' ? reply.message.trim().split('\n')[0] : (error as Error | null)?.message ?? 'no gateway to attach to'}`));
    });
  });
}

export class HermesGateway extends EventEmitter {
  attach: () => Promise<Attachment>;
  ws?: WebSocket; nextId = 1; stopping = false;
  pending = new Map<number, (reply: RpcReply) => void>();
  constructor({ attach }: { attach: () => Promise<Attachment> }) { super(); this.attach = attach; }
  get connected() { return this.ws?.readyState === WebSocket.OPEN; }
  async connect() {
    const { url, protocols, protocol } = await this.attach();
    if (this.stopping) return;
    // From loopback, without an Origin header (ws sends none unless asked), as the gateway requires.
    const ws = new WebSocket(url, protocols, { handshakeTimeout: 10000, maxPayload: 64 * 1024 * 1024 });
    await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    if (ws.protocol !== protocol) { ws.close(); throw new Error(`Hermes gateway: it answered with ${ws.protocol || 'no protocol'}, not ${protocol}.`); }
    this.ws = ws;
    ws.on('message', raw => this.receive(raw.toString()));
    ws.on('error', error => { if (!this.stopping) this.emit('fault', error); });
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = undefined;
      for (const resolve of this.pending.values()) resolve({ error: { code: -1, message: 'The Hermes gateway closed the connection.' } });
      this.pending.clear();
      if (!this.stopping) this.emit('close');
    });
  }
  receive(raw: string) {
    let message: any; try { message = JSON.parse(raw); } catch (error) { this.emit('fault', error); return; }
    if (message.id !== undefined && message.method === undefined) {
      const resolve = this.pending.get(message.id);
      if (resolve) { this.pending.delete(message.id); resolve(message); }
      return;
    }
    // A question the gateway asks a session's viewers (a clarification, a password) is the terminal's to answer: the
    // companion never does, not even to decline, which would settle it for the terminal too.
    if (message.id !== undefined && typeof message.method === 'string') { this.emit('request', { method: message.method, session_id: message.params?.session_id }); return; }
    if (message.method === 'event' && message.params && typeof message.params === 'object') this.emit('event', message.params);
  }
  call(method: string, params: Record<string, unknown> = {}, timeoutMs = 15000): Promise<RpcReply> {
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.OPEN) return Promise.resolve({ error: { code: -1, message: 'The Hermes gateway is not connected.' } });
    const id = this.nextId++;
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ error: { code: -1, message: `${method} timed out` } }); }, timeoutMs);
      this.pending.set(id, reply => { clearTimeout(timer); resolve(reply); });
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }
  close() { this.stopping = true; this.ws?.close(); }
}
