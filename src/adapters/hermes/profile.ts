import type { AgentProfile } from '../../core/adapter.ts';

export const hermesProfile: AgentProfile = {
  id: 'hermes', name: 'Hermes', product: 'Hermes Agent',
  turnEnd: 'message.complete', promptEvent: 'prompt',
  // A message Hermes surfaces before its final answer arrives as the turn runs, and session.steer reaches a running turn.
  streamsMessages: true, canSteer: true,
  eventWord: 'event', eventsWord: 'events',
  transport: 'gateway', wire: 'gateway prompt',
  requests: 'Messages that start with "[Voice request …]"',
};
