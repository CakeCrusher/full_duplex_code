import type { WebSocket } from 'ws';
import type { Harness } from './bridge.ts';
import type { Page } from './pages.ts';

// Diagnostics from the page's WebRTC receiver and sender that the audit keeps.
const TRANSPORT_FIELDS = ['clockRate', 'requestedJitterBufferMs', 'packetsReceived', 'packetsLost', 'packetsDiscarded', 'jitter', 'concealedSamples', 'silentConcealedSamples',
  'concealmentEvents', 'totalSamplesReceived', 'insertedSamplesForDeceleration', 'removedSamplesForAcceleration',
  'jitterBufferDelay', 'jitterBufferTargetDelay', 'jitterBufferMinimumDelay', 'jitterBufferEmittedCount'];
const OUTBOUND_FIELDS = ['packetsSent', 'bytesSent', 'retransmittedPacketsSent', 'nackCount', 'targetBitrate', 'totalPacketSendDelay',
  'remotePacketsLost', 'remoteJitter', 'roundTripTime', 'fractionLost', 'currentRoundTripTime', 'availableOutgoingBitrate'];
const PEER_STATES = ['new', 'checking', 'connecting', 'connected', 'completed', 'disconnected', 'failed', 'closed'];
// A level stamped this far from the bridge's clock is timed by the bridge instead.
const LEVEL_CLOCK_OFF_MS = 1000;

// The bridge's side of /voice for one page: the page's controls, audio levels
// and audit samples in, and bridge events out. Any page can change settings and
// start voice; audio and voice controls count only from the page running voice.
export function attachPage(bridge: Harness, ws: WebSocket, via: Page['via']) {
  const { pages } = bridge;
  const page = pages.add(ws, via);
  // Network jitter near the cutoff must not switch clocks every few levels.
  // Each forward jump would reset the half-second pause timer on Standby.
  let useBridgeClock = false;
  pages.send(page, { type: 'page', id: page.id });
  pages.send(page, bridge.status());
  pages.send(page, { type: 'timeline_history', ...bridge.timeline.snapshot() });
  pages.send(page, { type: 'history', events: bridge.uiEvents });
  // The page running voice, or the one listening on Standby.
  const runsVoice = () => bridge.voiceSessions.listensTo(page);
  ws.on('message', (raw: Buffer, isBinary) => {
    if (isBinary) {
      if (!runsVoice()) return;
      if (raw.length > 9600 || raw.length % 2) { bridge.fault(new Error('Invalid microphone audio frame'), page); ws.close(1008); return; }
      bridge.voiceSessions.lastAudioAt = Date.now();
      try {
        const sending = bridge.live?.state === 'active';
        bridge.live?.audio(raw);
        if (sending) bridge.voiceSessions.auditOf(bridge.live!)?.write('input', raw);
      } catch (error) { bridge.fault(error as Error); }
      return;
    }
    try {
      const event = JSON.parse(raw.toString());
      if (event.type === 'start') bridge.startLive(event.sdp, page, event.mode === 'resume' ? 'resume' : 'fresh', event.automatic === true).catch(error => bridge.fault(error, page));
      if (event.type === 'append_instruction') bridge.appendInstruction(event.text).catch(error => bridge.fault(error));
      if (event.type === 'page_ready' && ['granted', 'prompt', 'denied', 'unknown'].includes(event.microphone)) { page.ready = { microphone: event.microphone, clicked: event.clicked === true }; bridge.publish(bridge.status()); }
      if (event.type === 'voice_on_failed') { bridge.log({ type: 'sessions.voice_on_failed', page: page.id, message: event.message }); bridge.sessionSwitch.failed(event.message); }
      if (event.type === 'instruction_remove') bridge.removeInstruction(event.id).catch(error => bridge.fault(error));
      if (event.type === 'tuning_revert') bridge.revertTuning(event.id);
      // The operator's voice notes, from any page (notes.ts).
      if (event.type === 'note_start' && typeof event.id === 'string') bridge.notes.start(page, event.id, event.at, String(event.mimeType ?? ''));
      if (event.type === 'note_audio' && typeof event.id === 'string') bridge.notes.audio(page, event.id, event.data);
      if (event.type === 'note_end' && typeof event.id === 'string') bridge.notes.end(page, event.id, event.at);
      // Only pages that held a microphone send this, after their voice ended.
      if (event.type === 'audio_stopped') { bridge.log({ type: 'audio_stopped', liveRun: bridge.live?.reservation, page: page.id }); bridge.publish({ type: 'audio_stopped' }); bridge.saveTimeline(); }
      // Recorded from the page that is about to start voice too.
      if (event.type === 'mute') bridge.log({ type: 'voice.mute', muted: Boolean(event.muted), page: page.id });
      if (event.type === 'microphone_gate' && Number.isFinite(event.threshold) && event.threshold >= 0 && event.threshold <= .05) bridge.log({ type: 'voice.microphone_gate', threshold: event.threshold, page: page.id });
      if (!runsVoice()) return;
      // The page's own microphone levels: the watchdog tells a stalled GPT Live stream from a silent page by them.
      if (event.type === 'audio_level') bridge.voiceSessions.pageAudioAt = Date.now();
      if (event.type === 'stop') { if (bridge.voiceSessions.standby?.page === page) bridge.voiceSessions.endStandby('operator ended voice'); else bridge.live?.close('operator ended voice'); }
      // A backlogged page drops its audit copy first; the audit records the gap.
      if (event.type === 'audit_paused' || event.type === 'audit_resumed') {
        bridge.log({ type: `audio.${event.type}`, liveRun: bridge.live?.reservation, buffered: Number.isFinite(event.buffered) ? event.buffered : undefined, dropped: Number.isSafeInteger(event.dropped) ? event.dropped : undefined });
        if (event.type === 'audit_paused') bridge.audit?.allowGap('playback', 'microphone');
      }
      if (event.type === 'peer_state' && [event.connectionState, event.iceConnectionState].every(state => PEER_STATES.includes(state)))
        bridge.log({ type: 'audio.peer_state', at: Number.isFinite(event.at) ? event.at : undefined, receivedAt: Date.now(), liveRun: bridge.live?.reservation, connectionState: event.connectionState, iceConnectionState: event.iceConnectionState });
      if (event.type === 'playback_audio' && bridge.audit && event.voiceSessionId === bridge.live?.id && event.voiceSessionId === bridge.audit.sessionId
        && typeof event.pcm === 'string' && event.pcm.length <= 14000
        && Number.isSafeInteger(event.offsetSamples) && event.offsetSamples >= 0 && Number.isFinite(event.at)) {
        // The page records this session now: the one before it, kept open through its Standby, is complete.
        if (bridge.voiceSessions.pastAudit) { bridge.voiceSessions.pastAudit.close(); bridge.voiceSessions.pastAudit = null; }
        const pcm = Buffer.from(event.pcm, 'base64');
        if (pcm.length && pcm.length <= 9600 && pcm.length % 2 === 0) bridge.audit.write('playback', pcm, { offsetSamples: event.offsetSamples, at: event.at });
        if (typeof event.microphone === 'string' && event.microphone.length <= 14000) {
          const microphone = Buffer.from(event.microphone, 'base64');
          if (microphone.length === pcm.length) bridge.audit.write('microphone', microphone, { offsetSamples: event.offsetSamples, at: event.at });
        }
      }
      // On Standby the page goes on recording the microphone wherever there is sound (audio-worklet.ts): the track of the
      // session that went on Standby continues, on its own clock, until the next session's audit takes over.
      if (event.type === 'standby_audio' && typeof event.microphone === 'string' && event.microphone.length <= 14000
        && Number.isSafeInteger(event.offsetSamples) && event.offsetSamples >= 0 && Number.isFinite(event.at)) {
        const microphone = Buffer.from(event.microphone, 'base64');
        if (microphone.length && microphone.length <= 9600 && microphone.length % 2 === 0) bridge.voiceSessions.auditFor(event.voiceSessionId)?.write('microphone', microphone, { offsetSamples: event.offsetSamples, at: event.at, standby: true });
      }
      const live = bridge.live;
      // Late stats are kept, with their arrival time: a backlog is exactly when they matter.
      if (event.type === 'audio_transport' && live?.state === 'active' && event.voiceSessionId === live.id
        && Number.isFinite(event.at) && event.stats && typeof event.stats === 'object') {
        const outbound = event.direction === 'outbound', fields = outbound ? OUTBOUND_FIELDS : TRANSPORT_FIELDS;
        const stats = Object.fromEntries(fields.filter(key => Number.isFinite(event.stats[key])).map(key => [key, event.stats[key]]));
        bridge.log({ type: 'audio.transport', at: event.at, receivedAt: Date.now(), direction: outbound ? 'outbound' : undefined, liveRun: live.reservation, voiceSessionId: live.id, stats });
      }
      // The page's audio clock stops whenever its audio device does (the page fits it again, and says by how much: audio-io.ts).
      if (event.type === 'audio_clock' && Number.isFinite(event.movedMs)) bridge.log({ type: 'audio.clock_fitted', movedMs: event.movedMs, liveRun: bridge.live?.reservation, page: page.id });
      if (event.type === 'audio_level' && [event.at, event.durationMs, event.inputRms, event.outputRms].every(Number.isFinite)
        && event.durationMs > 0 && event.durationMs <= 500
        && event.inputRms >= 0 && event.inputRms <= 1 && event.outputRms >= 0 && event.outputRms <= 1) {
        // A level is never refused for its time: one stamped far from the bridge's clock (a page whose clock is off) takes
        // the bridge's. Refused, they left the bridge deaf: on Nov 16 a page's audio clock ended 6 s behind, every level
        // was dropped as stale, and voice went on Standby mid-sentence, 15 s into each connection, with no voice able to wake it.
        const now = Date.now();
        useBridgeClock = Math.abs(event.at - now) >= (useBridgeClock ? LEVEL_CLOCK_OFF_MS / 2 : LEVEL_CLOCK_OFF_MS);
        if (useBridgeClock) { event.pageAt = event.at; event.at = now; }
        bridge.log({ ...event, liveRun: bridge.live?.reservation, backlogMs: Number.isFinite(event.backlogMs) ? event.backlogMs : undefined });
        // The voice page's microphone tells the core when the operator is talking, and what the conversation is worth (Standby).
        if (page === bridge.voiceSessions.page) bridge.voiceSessions.mediator?.hear(event);
        bridge.voiceSessions.heard(event);
        const items = bridge.timeline.add(event);
        if (items.length) pages.broadcast({ type: 'timeline_update', items });
      }
    } catch (error) { bridge.fault(error as Error, page); }
  });
  // One page's connection trouble is logged, not shown on every page.
  ws.on('error', error => bridge.log({ type: 'page.error', page: page.id, message: error.message }));
  ws.on('close', (code, reason) => {
    const hadVoice = runsVoice();
    pages.remove(ws, code, reason.toString());
    bridge.notes.closePage(page);
    if (!hadVoice || bridge.stopping) return;
    bridge.publish({ type: 'audio_stopped' }); bridge.saveTimeline();
    if (bridge.voiceSessions.standby?.page === page) bridge.voiceSessions.endStandby('voice client disconnected'); else bridge.live?.close('voice client disconnected');
  });
}
