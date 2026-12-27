// The low-level settings that decide when and how agent updates reach GPT Live,
// and when voice goes on Standby to save its cost while the conversation is quiet.
// Each one trades the core principles in the README against each other; its
// description says how, from measurements on replayed real sessions, so that
// whoever sets it (a person, or Jev from the operator's instructions) knows
// what a change costs and buys. Defaults are the measured best balance, except
// the three hold settings: their defaults are the hold's original design values,
// and their levels were compared by replaying the recorded agent updates and the
// operator's recorded speech of ten runs (Oct 31 to Nov 12, 8,793 updates)
// through the hold rule, with nothing sent to GPT Live. That gives how many
// batches go and how long updates wait; what GPT Live then does with more or
// fewer batches was not measured, and each level says so.
import type { Hold } from './observation-feed.ts';

export interface Tuning {
  holdFirstMs: number;
  holdPerUpdateMs: number;
  holdLongestMs: number;
  thinkMs: number;
  pauseMs: number;
  /** How long neither the operator nor GPT Live must have spoken before the voice tool decides what goes to the agent (ms; mediator.ts, quiet). */
  quietMs: number;
  compactTokens: number;
  standbyAfterMs: number;
  wakeThreshold: number;
  /** How long the operator's voice must last, without a pause longer than WAKE_PAUSE_MS, to wake voice from Standby (ms; voice-sessions.ts). */
  wakeVoiceMs: number;
  /** After a long quiet, the next one is likely long too: Standby after this much quiet instead (0: never sooner). */
  standbyQuickMs: number;
  /** How long the conversation's previous quiet must have lasted for Standby to come sooner. */
  standbyQuickAfterMs: number;
  /** How sure Jev must be, once the conversation has gone quiet, that no meaningful exchange is about to begin, for Standby at once (0 to 1; jev.ts, QUIET). */
  standbyFrom: number;
  // What each input is worth in Standby's currency (activity.ts): speech per tenth of a second of sound, the rest per event.
  speechPrice: number;
  liveSpeechPrice: number;
  toolPrice: number;
  promptPrice: number;
  messagePrice: number;
  turnEndPrice: number;
  failurePrice: number;
  approvalPrice: number;
  requestPrice: number;
  /** How sure Jev must be that words belong in a fork of the agent's session before they go to one (0 to 1; jev.ts, forking). */
  forkFrom: number;
}

/** A setting's range, what it does, and the levels Jev chooses among, each with what it costs and buys (none: set only by hand). */
export interface Knob { min: number; max: number; describe: string; levels: { value: number; consequence: string }[];
  /**
   * The operator's own choice: Jev changes it only when they ask for this setting itself to change (jev-tuner.ts). For
   * the other settings Jev also weighs what their instructions and words call for.
   */
  asked?: boolean }

export const KNOBS: Record<keyof Tuning, Knob> = {
  holdFirstMs: { min: 0, max: 5000, describe:
    'How long the first agent update of a quiet stretch waits for more before going to GPT Live (ms). Longer turns bursts into fewer, larger batches: GPT Live speaks less often and more coherently (5 Fresh enough pays). 0 sends each update at once.',
    levels: [
    { value: 500, consequence: 'Fresher: replayed on recorded sessions, 10% more batches reach GPT Live than at 1000 (3.3 updates each instead of 3.6) and an update waits a median 3.3 s instead of 3.9. Expected, not measured: GPT Live remarks more often.' },
    { value: 1000, consequence: 'The default, the hold\'s original design value: on recorded sessions 3.6 updates to a batch, an update waiting a median 3.9 s.' },
    { value: 2000, consequence: 'Calmer: replayed on recorded sessions, 11% fewer batches (4.1 updates each) and a median wait of 4.9 s. Expected, not measured: fewer unprompted remarks.' },
  ] },
  holdPerUpdateMs: { min: 0, max: 5000, describe:
    'How much each further update in a burst extends the wait (ms), up to holdLongestMs. Higher groups a flood into one batch; lower keeps updates fresher.',
    levels: [
    { value: 500, consequence: 'A burst goes in sooner, in smaller pieces: replayed on recorded sessions, 13% more batches than at 1000 (3.2 updates each) and a median wait of 2.1 s instead of 3.9.' },
    { value: 1000, consequence: 'The default, the hold\'s original design value: on recorded sessions 3.6 updates to a batch, an update waiting a median 3.9 s.' },
    { value: 2000, consequence: 'A burst is gathered longer into one batch: replayed on recorded sessions, 11% fewer batches (4.1 updates each) and a median wait of 6.0 s.' },
  ] },
  holdLongestMs: { min: 0, max: 30000, describe:
    'The longest any agent update waits, also while the operator talks (ms). This caps staleness: replayed on recorded sessions at 10000, an update waited a median 3.9 s, and one in ten waited the full 10 s because the operator was talking.',
    levels: [
    { value: 5000, consequence: 'No update waits more than 5 s, also while the operator talks: replayed on recorded sessions, 9% more batches than at 10000, and about twice as many go in while the operator holds the floor (477 against 249).' },
    { value: 10000, consequence: 'No update waits more than 10 s (default): on recorded sessions a median wait of 3.9 s, and 249 of 2,424 batches went in while the operator held the floor.' },
    { value: 20000, consequence: 'For operators who talk at length: replayed on recorded sessions, about a third as many batches go in while the operator holds the floor (92 against 249), 5% fewer batches in all, and one update in ten waits 19 s or more.' },
  ] },
  thinkMs: { min: 0, max: 5000, describe:
    'How long after the operator stops talking agent updates keep waiting (ms). GPT Live decides whether to pass a request on 0.6–1 s after the operator stops; every request it dropped in live tests had an update land in that second (0 of 14 requests reached the agent in time without this wait, 31 of 32 with 2000). Lower: fresher updates, more risk to 1 You come first.',
    levels: [
    { value: 1000, consequence: 'Updates resume 1 s after the operator stops: fresher, but they can land while GPT Live decides whether to pass a request on, which dropped requests in live tests.' },
    { value: 2000, consequence: 'The measured balance (default): 31 of 32 requests reached the agent on time in live tests.' },
    { value: 3000, consequence: 'Agent updates, which can prompt GPT Live to speak up, wait 3 s after the operator stops: fewer interruptions for operators who pause mid-thought, think aloud, or ask not to be cut off.' },
  ] },
  pauseMs: { min: 0, max: 2000, describe:
    'Updates may land while the operator is actively talking and wait only once they pause this long (ms). Live runs on two real sessions: at 0, 3–6% of updates landed while the operator spoke (long turns reach the 10 s cap); at 700, 13–14%, but one of two spoken requests per run reached the agent 3–5 s later (4.5 and 6.4 s instead of 1.5 s) and GPT Live talked over the operator longer (6.3 and 2.3 s instead of 4.1 and 0.8 s).',
    levels: [
    { value: 0, consequence: 'Updates wait the whole time the operator talks (default): requests reach the agent fastest and GPT Live talks over the operator least.' },
    { value: 700, consequence: 'About three times as many updates land while the operator talks, for operators who want updates as they speak; some requests reach the agent a few seconds later and GPT Live talks over them a little more.' },
  ] },
  // The operator's rule (Nov 18): what goes to the agent is decided once "neither the person nor the voice companion is
  // talking for x amount of time", not after the reply's first sentence. Measured on the 402 turns of Nov 17 and 18
  // (.scratch/quiet-nov18/timing.py), where that decision came a median of 3.3 s after the operator's last word, having
  // read 7 words of the reply.
  quietMs: { min: 500, max: 10000, asked: true, describe:
    "How long neither the operator nor the voice companion must have spoken before the voice tool decides what goes to the coding agent (ms). It then reads the operator's turn whole, with all the companion said in reply; and when only the companion spoke, whether what it said leaves something with the agent. Lower: requests go sooner, more often before the companion has finished (it pauses inside a reply) or begun its reply, and what it says after that is read at the next quiet. Higher: the reply is whole more often, and every request waits that much longer. This one is the operator's to choose: change it only when they ask for it.",
    levels: [
    { value: 1000, consequence: 'Fastest: requests that went were decided a median of 2.5 s after the operator\'s last word. The companion pauses that long inside a reply 189 times in 2,305 pauses, and had not begun its reply yet in 71 of 402 turns.' },
    { value: 1500, consequence: 'The default: a median of 3.8 s (6 s over all turns, as the reply is heard out), having read 12 words of the reply instead of 7. The companion pauses that long inside a reply 29 times in 2,305, and had not begun its reply yet in 37 of 402 turns.' },
    { value: 2000, consequence: 'A median of 5.9 s for requests that went. The companion pauses that long inside a reply 11 times in 2,305, and had not begun its reply yet in 21 of 402 turns.' },
    { value: 3000, consequence: 'Slowest: a median of 8.2 s for requests that went; the reply is almost always whole (1 pause in 2,305 is longer).' },
  ] },
  compactTokens: { min: 0, max: 1000000, describe:
    "When one batch's tool work (calls and their outputs) is over this many tokens, it becomes a single line saying which tools ran; the agent's own words, failures, prompts and turn ends still arrive whole. On the same 5.5 minutes of a real session, compacting at 900 halved GPT Live's unprompted talk (147 words instead of 304; 76 s of speech instead of 137) and it never started talking over the operator (twice without compaction), for 14% fewer tokens received. It can only cost questions whose answer is in tool details: 19 of the 55 real operator questions answerable from the session (36 need only the agent's own words). It also makes answers more accurate: replaying 19 real questions, GPT Live answered as many itself either way and was wrong less often with compaction (3 against 8); a text reader on 30 real questions was wrong 6 times at 900, 8 at 300, 13 at 2000 and 10 without compaction (10 with only the agent's words): too little detail and too much both cost accuracy. 1000000 never compacts.",
    levels: [
    { value: 900, consequence: 'Heavy tool work becomes one line (default): calmest speech, fewest wrong answers, longest-lasting context; questions whose answer is in heavy tool output go to the agent.' },
    { value: 3000, consequence: 'Only very heavy tool work becomes one line: more detail reaches GPT Live, but a reader was wrong more often with more detail (13 of 30 at 2000, against 6 at 900).' },
    { value: 1000000, consequence: 'Never compact: GPT Live sees every tool result and can answer the most questions itself; its context fills faster.' },
  ] },
  // Standby's settings. Every consequence below was measured by replaying the operator's 181 recorded voice
  // sessions (59 hours, Sep 13 - Oct 18) through Standby's rules, changing one setting at a
  // time from the defaults, which the operator chose in the Standby sandbox (Oct 18).
  standbyAfterMs: { min: 0, max: 600000, asked: true, describe:
    "Standby's quiet window (ms): how long everything that happens counts in Standby's currency. Each spend counts at full value for exactly this long and then drops out; nothing else decays. Voice keeps drifting toward Standby: once a voice session has been Live for one window, whenever the currency in the window is worth less than wakeThreshold, GPT Live disconnects and its billing ($0.05 a minute) stops, while the page keeps listening and fdc keeps watching the agent. When the currency reaches the threshold again, voice wakes: it resumes the paused GPT Live session (a fork, keeping the whole conversation; about 2 s to start while the conversation is short, 5 to 10 s once it has grown), or starts a new one seeded with the conversation's text (about 1.7 s) when fdc itself was updated since it started or its context is past 20%, and the operator's held words are replayed to it first. GPT Live bills each session at least 15 s, so a window under 15 s saves nothing on a session that wakes for little. This window is the main lever on cost and on how often voice wakes: shorter saves more and wakes more, disconnecting during the operator's pauses; longer saves less, wakes less and stays connected through pauses. A resumed wake keeps everything; a new one drops agent details older than the startup history. Someone was speaking 46% of the time in recorded conversations, so Standby can save at most about a quarter. The operator chose 20 s from the measurements of Nov 16 and changes it by saying so: shorter when they ask for voice to go on Standby after less quiet; longer when they say it keeps disconnecting or waking up, or answers late after a pause; 0 only when they ask for voice never to pause; a time they name is the level nearest to it.",
    levels: [
    { value: 0, consequence: 'Never on Standby: voice stays connected and billed the whole time it is on, as before Standby. Nothing wakes and GPT Live misses nothing.' },
    { value: 10000, consequence: "Cheapest: saved 26% of the cost of recorded conversations, but woke 26 times an hour (4.5 of them for noise), and GPT Live missed 84 s an hour of what it would have said. A 10 s pause while the operator thinks disconnects it." },
    { value: 15000, consequence: 'The operator\'s choice Nov 14 to 16 (and until Oct 28): saved 21%, woke 18 times an hour (3.3 of them for noise); GPT Live missed 52 s an hour of what it would have said. With Jev\'s reading from 0.5: 9.1 Standbys an hour that a meaningful exchange follows within 20 s.' },
    { value: 20000, consequence: 'The default, the operator\'s choice on Nov 16 with Jev\'s reading from 0.5: 5.9 Standbys an hour that a meaningful exchange follows within 20 s, against 9.1 at 15 s, for 1.5 points less of the voice bill saved. Alone: saved 18%, woke 13 times an hour (2.4 for noise); GPT Live missed 34 s an hour.' },
    { value: 30000, consequence: 'Saved 14%, woke 8 times an hour (1.6 for noise); GPT Live missed 19 s an hour.' },
    { value: 60000, consequence: 'The operator\'s choice Oct 28 to Nov 14: saved 8%, woke 3 times an hour (0.7 for noise); GPT Live missed 3 s an hour. It rarely disconnects except when the operator steps away.' },
    { value: 120000, consequence: 'Saved 5%, woke less than once an hour: only long absences disconnect it.' },
  ] },
  // Measured on every moment the conversation fell quiet while voice was connected, Oct 31 to Nov 13 (3,431 moments, 16.7 h
  // of voice billed): what came next, against the 60 s window alone (.scratch/round2/standby). How long the previous quiet
  // lasted predicted a minute of quiet best (AUC .72); Jev reading the conversation hardly did (.55, and nothing added
  // to the previous quiet's .72).
  standbyQuickMs: { min: 0, max: 600000, describe:
    "After a long quiet the next one is usually long too (the operator reading, or working elsewhere): once the conversation's previous quiet lasted standbyQuickAfterMs, voice goes on Standby after this much quiet instead of standbyAfterMs. 0 never goes sooner. Waking costs the operator a moment: the voice's first words came a median 6.3 s after they started speaking, their own words included.",
    levels: [
    { value: 0, consequence: 'Never sooner: Standby only after standbyAfterMs of quiet, as before Nov 14.' },
    { value: 5000, consequence: 'The default, with standbyQuickAfterMs 60 s: of 272 early Standbys, 173 came before a minute of quiet and 99 before something within the minute (a wake that would not have happened); saved 20% of the voice time billed (about $10 in two weeks), wakes 20.6 -> 26.5 an hour.' },
    { value: 10000, consequence: 'With standbyQuickAfterMs 60 s: saved 18%, wakes 20.6 -> 25.2 an hour.' },
    { value: 20000, consequence: 'With standbyQuickAfterMs 60 s: saved 14%, about 3 more wakes an hour.' },
  ] },
  standbyQuickAfterMs: { min: 0, max: 3600000, describe:
    "How long the conversation's previous quiet (nobody speaking) must have lasted for Standby to come after standbyQuickMs instead of standbyAfterMs. Lower catches more quiets and wakes more often.",
    levels: [
    { value: 20000, consequence: 'With standbyQuickMs 10 s: saved 30% of the voice time billed, wakes 20.6 -> 50.1 an hour (493 early Standbys that something followed within the minute, against 197 right).' },
    { value: 30000, consequence: 'With standbyQuickMs 10 s: saved 26%, wakes 20.6 -> 40.3 an hour (329 wrong against 184 right).' },
    { value: 60000, consequence: 'The default, with standbyQuickMs 5 s: saved 20%, wakes 20.6 -> 26.5 an hour (99 wrong against 173 right).' },
  ] },
  // Measured by replaying every recorded quiet of Oct 31 to Nov 14 (1,635 decision points: 2 s after the voice companion
  // stopped speaking, or 6 s after the operator did if it gave no answer) with the 20 s quiet window, in order, voice on
  // Standby staying there until the operator's voice or agent news would wake it. A Standby interrupts, on the
  // operator's definition of Nov 16, when a meaningful exchange (a steer, or news they listened to and accepted) begins
  // within 20 s of it: judged blind on 400 of the quiets, weighted to all. Rates are per hour of voice connected in the
  // recordings; the saving is a share of what an always-connected voice would bill (.scratch/round2/standby, tune.html).
  standbyFrom: { min: 0.05, max: 1, asked: true, describe:
    "How sure Jev must be that no meaningful exchange is about to begin (0 to 1) for voice to go on Standby at once when the conversation goes quiet, instead of waiting out the quiet window (standbyAfterMs). Jev reads the conversation once the voice companion has had its say, as the operator judges it: how engaged they seem, whether they have just handed the agent a long task, whether they asked something that gets an immediate answer; a spoken request to go quiet, sleep or stand by counts as sure. A Standby that interrupts costs the operator a moment: voice is back a few seconds after they speak, their words included. Lower: Standby more often and sooner, more of the voice bill saved, more exchanges interrupted. Higher: only when Jev is surer. 1: never on Jev's word, only the quiet window. The operator chose 0.5 from these measurements and changes it by saying so: lower when they ask for voice to go on Standby sooner, more readily or more often by itself; higher when they say it goes on Standby too eagerly or too soon, or while they are still talking or listening; 1 when they want Standby only after the quiet window, never on Jev's reading; a score they name is the level nearest to it.",
    levels: [
    { value: 0.4, consequence: 'Leans furthest toward Standby: 37 Standbys an hour, 13 of them interrupting a meaningful exchange (one begins within 20 s), against 6 at 0.5; saved 38% of what an always-connected voice would bill, against 35%.' },
    { value: 0.5, consequence: "The default, the operator's choice (Nov 16, with the 20 s quiet window): 29 Standbys an hour, 5.9 of them interrupting; saved 35%. Every recorded spoken request for Standby passed it (7 of 7)." },
    { value: 0.6, consequence: 'Only when Jev is surer: 25 Standbys an hour, 5.2 of them interrupting; saved 33%. 5 of 7 recorded spoken requests for Standby passed it.' },
    { value: 0.7, consequence: "Hardly ever on Jev's word: 22 Standbys an hour, 4.9 of them interrupting; saved 32%. 3 of 7 recorded spoken requests for Standby passed it." },
    { value: 1, consequence: "Never on Jev's word: Standby only after the quiet window (21 an hour, 4.7 of them interrupting; saved 31%)." },
  ] },
  wakeThreshold: { min: 1, max: 1000, describe:
    "How much currency in the quiet window keeps voice Live, and wakes it from Standby. Everything is priced in one currency by the price settings, by default: each tenth of a second of the operator's sound or of GPT Live's audio 20; each display batch of an agent message 10 (a message is usually about 3 batches); a finished turn 50; a failed turn 50; an approval request 100; a request GPT Live passes on 100; a tool call or a prompt 1. At the default 50: an approval, a request, or a finished or failed turn always wakes it; tool calls practically never do (50 within the window); about 0.3 s of the operator's sound in the window keeps it Live. Their voice wakes it another way, by lasting (wakeVoiceMs): the levels' seconds of sound and noise wakes were measured before Nov 17, when sound woke it through this currency, and now say only how much sound keeps it Live. The levels' finished turns that waited silently were measured with a finished turn worth 30; at 50 they wake it up to a threshold of 50. Higher: voice is on Standby more, but more finished turns wait silently until the operator speaks, and GPT Live misses more of what it would have said; above 100 even an approval request no longer wakes it. Lower: the reverse. Choose higher when the operator says the agent's news wakes it too readily; lower when they say they missed that the agent finished, or want to hear about its work right away.",
    levels: [
    { value: 10, consequence: 'Any agent message, finished turn, or tenth of a second of sound wakes it: saved 18%, 5.0 wakes an hour for noise; GPT Live missed 22 s an hour; every finished turn is reported at once.' },
    { value: 30, consequence: 'A finished turn alone wakes it, or 0.2 s of sound: saved 20%, 4.1 noise wakes an hour; GPT Live missed 45 s an hour.' },
    { value: 50, consequence: 'The default: 0.3 s of sound, a finished turn with its message, an approval or a request wakes it: saved 21%, 3.3 noise wakes an hour; GPT Live missed 52 s an hour; 0.1 finished turns an hour waited silently.' },
    { value: 80, consequence: 'It takes 0.4 s of sound, an approval or a request; a finished turn only with a long message: saved 23%, 2.7 noise wakes an hour, but 1.5 finished turns an hour waited silently until the operator spoke; GPT Live missed 85 s an hour.' },
    { value: 100, consequence: 'It takes 0.5 s of sound, an approval or a request: saved 24%, 2.4 noise wakes an hour; 2 finished turns an hour waited silently; GPT Live missed 95 s an hour.' },
    { value: 150, consequence: 'It takes 0.8 s of sound or several agent events together, and an approval request alone no longer wakes it: saved 27%, 2.0 noise wakes an hour; 3 finished turns an hour waited silently; GPT Live missed 126 s an hour.' },
  ] },
  // Measured on the operator's five sessions of Nov 16-17 (.scratch/wake): of 103 wakes by the microphone, GPT Live
  // transcribed words of theirs after 81, and nothing to speak of after 22 (a video playing, other voices, noise). Each
  // level: the same microphone levels, replayed with pauses of up to half a second inside a stretch of voice.
  wakeVoiceMs: { min: 300, max: 10000, asked: true, describe:
    "How long the operator's voice must go on, without a pause longer than half a second, to wake voice from Standby (ms). While it lasts, the page lets them hear it being picked up, rising until voice wakes; their words from the start of it are replayed to GPT Live, so none are lost. Only their voice is held to this: the agent's news wakes voice through the currency as before, and while voice is Live their sound keeps it Live as before. Lower: short remarks wake it, and so do more sounds that are not the operator talking to it. Higher: fewer wakes for nothing, and the operator must talk longer before it listens. This one is the operator's to choose: change it only when they ask for it.",
    levels: [
    { value: 300, consequence: 'As before Nov 17: a third of a second of voice wakes it. All 22 of the 22 recorded wakes for nothing happen.' },
    { value: 500, consequence: 'Half a second of voice wakes it, between the shortest setting and the one-second default.' },
    { value: 1000, consequence: "The default, the operator's choice (Nov 17, after a day at 2000, which they halved): 13 of the 22 wakes for nothing still happen; 77 of the 81 times the operator did speak, voice wakes within 8 s of when it did." },
    { value: 1500, consequence: '8 of the 22 wakes for nothing still happen; 68 of 81 real ones come within 8 s.' },
    { value: 2000, consequence: '5 of the 22 wakes for nothing still happen; 57 of 81 real ones come within 8 s, about a second later, the others once the operator has gone on talking for 2 s.' },
    { value: 3000, consequence: '2 of the 22 wakes for nothing still happen; 41 of 81 real ones come within 8 s, about 2 s later.' },
  ] },
  speechPrice: { min: 0, max: 1000, describe:
    "What each tenth of a second of the operator's microphone sound that passes the noise gate is worth in Standby's currency. Sound includes noise the gate lets through: a cough, a door, typing near the microphone. With the threshold at 50, the default 20 means about 0.3 s of sound in the window keeps voice Live. It no longer wakes voice from Standby: their voice does that by lasting (wakeVoiceMs), and the levels below were measured before Nov 17, when sound woke it through this price. Lower: voice stays Live less after the operator stops talking. Higher: the slightest sound keeps it Live. Choose lower when the operator wants Standby to come sooner despite sounds around them; higher when it goes on Standby while they are still talking.",
    levels: [
    { value: 5, consequence: 'About 1 s of sound wakes it: saved 24%, 1.7 noise wakes an hour; GPT Live missed 70 s an hour.' },
    { value: 10, consequence: 'About 0.5 s of sound: saved 22%, 2.3 noise wakes an hour; GPT Live missed 60 s an hour.' },
    { value: 20, consequence: 'The default: about 0.3 s of sound: saved 21%, 3.3 noise wakes an hour.' },
    { value: 30, consequence: 'About 0.2 s of sound: saved 20%, 4.1 noise wakes an hour.' },
    { value: 50, consequence: 'Any tenth of a second of sound, a click or a knock included: saved 19%, 5.3 noise wakes an hour.' },
  ] },
  liveSpeechPrice: { min: 0, max: 1000, describe:
    "What each tenth of a second of GPT Live's audio is worth in Standby's currency. It keeps voice Live while GPT Live talks and for the window after, so Standby never begins mid-answer. GPT Live can't talk on Standby, so this never wakes it. At the defaults it barely changes anything (21% saved at 5, 20 or 50). Keep the default unless the operator says GPT Live gets cut off while answering; then raise it.",
    levels: [
    { value: 5, consequence: 'Saved 21%, 18.3 wakes an hour: a short answer counts for less, so Standby follows it a little sooner.' },
    { value: 20, consequence: 'The default: saved 21%, 17.7 wakes an hour.' },
    { value: 50, consequence: 'Saved 21%, 17.6 wakes an hour: no practical difference from the default.' },
  ] },
  toolPrice: { min: 0, max: 1000, describe:
    "What each of the agent's tool calls and results, failed ones included, is worth in Standby's currency. At the default 1, it would take 50 within the window: tool calls practically never keep voice Live or wake it, so GPT Live stays on Standby while the agent works quietly and hears about the work when its message or turn end arrives. Higher: busy agent work keeps voice Live and wakes it, so GPT Live follows the work as it happens and misses less of what it would have said, for a little less saved. Choose higher when the operator wants running commentary on the agent's work; keep low when they want quiet until results.",
    levels: [
    { value: 0, consequence: 'Tool calls never count: the same as 1 in practice (21% saved).' },
    { value: 1, consequence: 'The default: tool calls hardly count: saved 21%; GPT Live missed 52 s an hour.' },
    { value: 5, consequence: 'Ten tool calls in the window wake it: saved 20%; GPT Live missed 39 s an hour.' },
    { value: 10, consequence: 'Five tool calls in the window wake it: saved 19.5%; GPT Live missed 24 s an hour.' },
  ] },
  promptPrice: { min: 0, max: 1000, describe:
    "What each prompt the agent receives is worth in Standby's currency: one typed in its terminal, or a request delivered by voice (the voice request itself is priced by requestPrice). At the default 1 it barely counts. At 50 a prompt typed in the terminal wakes voice, so GPT Live follows what the operator types. Choose higher when the operator says GPT Live should notice what they type.",
    levels: [
    { value: 1, consequence: 'The default: prompts barely count: saved 21%.' },
    { value: 10, consequence: 'Saved 21%: no practical difference from the default.' },
    { value: 50, consequence: 'A typed prompt wakes voice: saved 20.4%; GPT Live missed 42 s an hour instead of 52.' },
  ] },
  messagePrice: { min: 0, max: 1000, describe:
    "What each display batch of an agent message is worth in Standby's currency (Claude shows a message in about 3 batches; Codex and Pi a whole message at once). With the threshold at 50, a message alone rarely wakes voice (5 batches); a finished turn wakes it by itself (turnEndPrice). Higher: the agent's messages wake voice as they come, mid-turn included. Lower: fewer wakes mid-turn. Choose higher when the operator wants to hear the agent's messages as they arrive; 0 only if they ask for silence until the agent finishes.",
    levels: [
    { value: 0, consequence: 'Messages never count, only finished turns wake it: saved 23%; GPT Live missed 91 s an hour.' },
    { value: 10, consequence: 'The default: a message alone rarely wakes it: saved 21%.' },
    { value: 30, consequence: 'Longer messages wake it mid-turn: saved 20.6%; GPT Live missed 47 s an hour.' },
    { value: 50, consequence: 'Every message wakes it: saved 19.9%; GPT Live missed 31 s an hour.' },
  ] },
  turnEndPrice: { min: 0, max: 1000, describe:
    "What the agent finishing its turn (or completing a task, or its session ending) is worth in Standby's currency. At the default 50, the threshold, a finished turn wakes voice by itself, whatever the agent, and GPT Live reports it. At 30 it took the final message too: Claude's, shown in several batches, mostly made it, but Codex and Pi send a whole message as one, and 9 of 10 Codex turns and 3 of 5 Pi turns that ended on Standby (Oct 24-28) waited silently until the operator spoke. Lower: finished turns wait silently. Choose lower only if the operator asks not to be told until they ask.",
    levels: [
    { value: 10, consequence: '1.1 finished turns an hour waited silently until the operator spoke; saved 21.7%.' },
    { value: 30, consequence: 'A finished turn wakes it only with a final message of two batches or more: Claude\'s mostly, Codex\'s and Pi\'s never; saved 21%.' },
    { value: 50, consequence: 'The default: every finished turn wakes it, whatever the agent: saved 21%; none waited silently.' },
  ] },
  failurePrice: { min: 0, max: 1000, describe:
    "What the agent's turn failing is worth in Standby's currency. Failed turns were rare in recorded conversations: no measurable effect on cost between 10 and 100. At the default 50, a failure alone wakes voice, whatever the agent; at 30 only with an error message of two batches or more. Choose lower only if the operator asks not to hear about failures until they ask.",
    levels: [
    { value: 30, consequence: 'A failure with a long enough error message wakes it.' },
    { value: 50, consequence: 'The default: every failure wakes it at once; no measurable cost.' },
  ] },
  approvalPrice: { min: 0, max: 1000, describe:
    "What the agent needing the operator is worth in Standby's currency: an approval, a question, a denial. At the default 100, above the threshold of 50, it always wakes voice, so GPT Live can tell the operator the agent is waiting. Rare in recorded conversations, so no measurable cost. Keep it at or above the threshold; lower it only if the operator says not to be woken for approvals.",
    levels: [
    { value: 30, consequence: 'An approval request alone no longer wakes it: the agent can wait for the operator unnoticed until they speak.' },
    { value: 100, consequence: 'The default: an approval request always wakes it.' },
  ] },
  requestPrice: { min: 0, max: 1000, describe:
    "What a request GPT Live passes on to the agent is worth in Standby's currency. It keeps voice Live for the window after a request, so GPT Live can tell the operator what comes of it. Requests come with the operator's speech, which already keeps voice Live, so it barely changes cost (21% saved from 30 to 100). Keep the default.",
    levels: [
    { value: 30, consequence: 'Saved 21%, 18 wakes an hour: no practical difference from the default.' },
    { value: 100, consequence: 'The default: a request keeps voice Live for the window after it.' },
  ] },
  // Forks (forks.ts; the question is in jev.ts, forking). Measured on 671 recorded requests (Nov 2 to 18), 317 made
  // while the agent worked and 354 while it was idle, labeled on the operator's rule by blind judges
  // (.scratch/forks-nov18): 123 that belong in a fork, 414 requests for work, 134 that should not have gone to the agent.
  forkFrom: { min: 0.05, max: 1, asked: true, describe:
    "How sure Jev must be that the operator's words belong in a fork of the agent's session before they go to one (0 to 1): a question asked aside (a clarifying question, something to explain to them, with nothing asked to be done), or a fork they ask for by name. It doesn't matter whether the agent is working. A fork answers without touching the main session, and is left behind afterward: work sent to one unasked is lost to the main session and has to be asked again, while a question left on the main session is answered there. Lower: more questions get a fork, and more requests for work go to one too. Higher: forks only for the clearest questions. The operator sets it by saying so: lower when they ask for their questions to get a fork more often or to interrupt the work less; higher when they say something they asked for went to a fork, or that it forks too much; a score they name is the level nearest to it.",
    levels: [
    { value: 0.4, consequence: 'Forks most: 105 of the 123 requests that belong in a fork got one, and 54 of 414 requests for work went to one too.' },
    { value: 0.5, consequence: "The default since Nov 18, when the operator asked for the question to be measured again and the level set anew: 102 of 123 got a fork; 40 of 414 requests for work went to one too, most of them questions about the work or pushing back on it. While the agent works it finds 34 of 37, as many as their choice of Nov 15 did (0.55 on the question as it was then worded: 30 of 34)." },
    { value: 0.6, consequence: '90 of 123 got a fork; 23 of 414 requests for work went to one too.' },
    { value: 0.7, consequence: '78 of 123 got a fork; 13 of 414 requests for work went to one too.' },
    { value: 0.8, consequence: 'Forks only for the clearest: 48 of 123 got a fork; 4 of 414 requests for work went to one too.' },
  ] },
};

// Standby's defaults are the operator's choice in the Standby sandbox (Oct 18).
export const DEFAULT_TUNING: Tuning = { holdFirstMs: 1000, holdPerUpdateMs: 1000, holdLongestMs: 10000, thinkMs: 2000, pauseMs: 0, quietMs: 1500, compactTokens: 900, standbyAfterMs: 20000, wakeThreshold: 50, wakeVoiceMs: 1000, standbyQuickMs: 5000, standbyQuickAfterMs: 60000, standbyFrom: 0.5,
  speechPrice: 20, liveSpeechPrice: 20, toolPrice: 1, promptPrice: 1, messagePrice: 10, turnEndPrice: 50, failurePrice: 50, approvalPrice: 100, requestPrice: 100, forkFrom: 0.5 };

/** Settings from partial overrides: unknown names and values out of range are refused. */
export function tuning(overrides: unknown = {}, base: Tuning = DEFAULT_TUNING): Tuning {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('Tuning must be an object of setting names and numbers.');
  const result = { ...base };
  for (const [name, value] of Object.entries(overrides)) {
    const knob = KNOBS[name as keyof Tuning];
    if (!knob) throw new Error(`Unknown tuning setting: ${name}`);
    if (typeof value !== 'number' || !Number.isFinite(value) || value < knob.min || value > knob.max) throw new Error(`${name} must be a number from ${knob.min} to ${knob.max}.`);
    result[name as keyof Tuning] = value;
  }
  return result;
}

/** The batching hold the settings describe. */
export const holdOf = ({ holdFirstMs, holdPerUpdateMs, holdLongestMs }: Tuning): Hold => ({ firstMs: holdFirstMs, perUpdateMs: holdPerUpdateMs, longestMs: holdLongestMs });
