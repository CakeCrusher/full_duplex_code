# Using Full-Duplex Code

Full-Duplex Code adds a voice companion to your normal Claude Code terminal, or to Codex, Pi, Antigravity or Hermes (see [Use Codex](#use-codex), [Use Pi](#use-pi), [Use Antigravity](#use-antigravity) and [Use Hermes](#use-hermes)). This guide describes Claude Code first. GPT Live 1 handles the conversation with you; Claude Code remains the coding agent that reads files, runs commands, and makes changes.

You can talk while Claude works, ask about its progress, and give corrections. You can also type directly into Claude. The companion receives hook observations from that same session: submitted prompts, assistant messages, tool arguments and results, file edits, errors, and lifecycle updates.

## Before you start

You need:

- Node.js 22.18 or newer and npm. Node runs the TypeScript sources directly; there is no build step.
- Claude Code installed and signed in. Confirm that running `claude` in a terminal works.
- An OpenAI API key with access to `gpt-live-1`.
- Chrome and a microphone. Headphones can help keep speaker audio out of your microphone.

The tested setup is macOS with Chrome. Other operating systems have not been validated. Claude Code must support channels and the hooks used by this application; organization policies may restrict channel access.

### Sign in with ChatGPT

Sign in with ChatGPT does not currently support GPT Live, so a ChatGPT plan cannot replace the API key. With a plan token, OpenAI allows only `GET /v1/models` and `POST /v1/responses`, and its preview limitations state that "Audio/video input… [is] not supported by this flow" ([OpenAI's docs](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)). GPT Live is `/v1/live/sessions` (the voice endpoint the bridge opens, in [`live-session.ts`](src/core/live-session.ts)). Tested on 2026-10-03 with a Pro plan: `POST /v1/live/sessions` (WebRTC) and its WebSocket both returned `401 rejected_by_access_enforcement` / `no_matching_rule`, while the same requests with an API key connected and talked.

## Install and configure

```sh
git clone https://github.com/CakeCrusher/full_duplex_code.git
cd full_duplex_code
npm ci
npm link
```

`npm link` puts the `fdc` command on your PATH. Without it, run `npm --prefix /path/to/full_duplex_code start -- <agent> …` from your project's folder instead of `fdc <agent> …`.

Create `.env` in the cloned repository and add your OpenAI key:

```dotenv
OPENAI_API_KEY=your-key-here
```

A ChatGPT plan can't replace the key: Sign in with ChatGPT doesn't currently support GPT Live's voice endpoint (see [Sign in with ChatGPT](#sign-in-with-chatgpt)). If you'd like it, ask OpenAI to prioritize it on the [developer forum](https://community.openai.com/).

If `.env` already exists, edit it instead of replacing it. You can alternatively set `OPENAI_API_KEY` in your environment. This file is ignored by Git. The key stays on the local server; it is not sent to the browser or the Claude subprocess.

Check the setup without starting a paid voice session:

```sh
fdc doctor
```

The output reports whether Claude is installed and signed in, whether the key is present, and recorded local usage. It checks key presence, not whether OpenAI will accept it or grant model access.

## Start a coding session

In your project's folder, put `fdc` in front of the command you normally use to start Claude Code:

```sh
cd /path/to/your/project
fdc claude
```

Claude works in the folder you run `fdc` from. Everything after `claude` is Claude's own command line, passed through unchanged; see [Pass arguments to Claude Code](#pass-arguments-to-claude-code).

The launcher prints the companion link and waits. Open the link in Chrome, then press Enter to start Claude, or Ctrl-C to quit. Claude fills the terminal once it starts, which hides the link until you exit. Accept Claude's development-channel notice and any workspace trust prompt. The page asks for the microphone before anything else; choose **Allow while visiting the site** so Chrome remembers. Once the channel connects, click **Start voice** and wait for the greeting.

The launcher does not open a browser for you. That link grants access to your local companion, so keep it private. With several sessions running, one tab holds them all; see [Several sessions at once](#several-sessions-at-once).

A Claude process that was already running must be restarted through this launcher to attach the companion. Use the resume command below to keep an existing conversation.

## Talk and type

| What you want | Example |
| --- | --- |
| New work | “Ask Claude to add a settings page.” |
| A progress update | “What is Claude working on?” |
| An explanation | “Why did it choose that approach?” |
| A correction | “Use SQLite for this version.” |
| Recall of terminal input | Type a request into Claude, then ask, “What did I just tell Claude?” |

After the channel confirms a spoken request was sent, the companion is prompted to say so briefly. This receipt does not mean Claude has started or completed it.

The companion can answer from the conversation and agent updates it already has. If it needs Claude to investigate or change something, it sends a request into the same Claude session. Claude handles queued requests at its normal processing opportunities.

You do not need to wait for Claude to finish before speaking. Interrupting the companion's speech does not interrupt Claude's work. New spoken instructions do not press Escape or cancel an active Claude operation.

## Read the live timeline

The page shows the essentials: the voice controls, the live meters, and three tracks on one clock: the transcript, the agent's events and the requests passed on. **Developer mode** (top right, remembered in this browser) adds the other three tracks, the inspector's JSON, the GPT Live prompt, the microphone threshold and the delivery details.

**Live meters** show the current voice session over the last five minutes, each with a session total: tokens sent to GPT Live per minute, how full its context window is (as GPT Live reports it, about every 15 s), its words and yours per minute, and requests passed on to the agent.

With Developer mode, the browser shows six tracks:

| Track | What it shows |
| --- | --- |
| Operator audio | Microphone activity after the noise gate and mute, including quiet word endings. Filtered background noise leaves gaps. |
| Live speech | Audio actually rendered by the browser, including overlap with your microphone. |
| API transcript | Input ASR and Live’s output transcript on separate rows. Input text can be inaccurate even during silence; it is not proof you spoke. |
| Harness hooks | Every raw observation, including tool calls/results, file changes, displayed text, and lifecycle hooks, at bridge receipt time. The filtered Live view goes to thinking; originals remain here. |
| Context to Live | Every actual thinking append and commentary append, from send to acknowledgment. Click for the exact JSON. Acknowledgment does not mean the model has finished using the content. |
| Requests to harness | Spoken request delivery and prompts submitted directly in the terminal. A request that waits to go (held for the turn's end, or for the agent to connect) is a dashed bar from the moment fdc decided to send it, growing until it is sent; a tick marks each moment more was added to it. |

Hover over an item to see its text and timing. Click or tap to pin the full details below the chart; keyboard focus works too. Use **Window** to zoom, the arrow buttons or history slider to look back, and **Follow live** to return to the current moment. Inspecting or reviewing the chart does not pause the microphone, the companion, or Claude.

Bars represent durations; thin markers represent instant events. Request durations describe delivery, not how long Claude spends executing a task. Transcript timing may differ from playback because text and audio travel separately. Microphone activity is a level estimate, not a guarantee that every sound is speech.

Output captions can also omit words that were spoken, or include words absent from the audio. A sentence ending in the transcript is therefore not proof of an audible cutoff. Compare the saved API output and browser playback recordings when investigating missing speech.

Runs also save `audio.transport` events once per second with the browser receiver’s packet and audio-repair counters. These help distinguish native model pauses from degraded delivery. A final lost-packet count of zero does not rule out earlier damage: late packets may arrive after the browser already substituted sound. The counters are diagnostics; they do not alter playback.

The browser's audio clock stops whenever its audio device does, usually for a second or two, and never catches up. The page checks it against the wall clock ten times a second and corrects its timestamps within about a second and a half; each correction is saved as `audio.clock_fitted` with how far the clock had moved (`movedMs`). One of these marks a hole of that length in the audio, both ways: nothing played and nothing was captured while the device stood still, and `playback.wav` and `microphone.wav` are that much shorter than the wall clock. Before Nov 16 the timestamps stayed behind for the rest of the session, and once they were 5 seconds behind the launcher ignored the page's audio levels: voice went on Standby mid-sentence, 15 seconds into every connection, and speaking could not wake it until the tab was reloaded. Now a level is never ignored for its timestamp: one that is far off (a page on a device whose clock differs) is timed by the launcher, and keeps the page's own time as `pageAt`.

Where supported, the browser requests a 200 ms target for WebRTC’s existing network jitter buffer to help recover late packets. Actual delay is chosen by the browser and varies with the connection. Incoming and outgoing audio continue simultaneously; the app does not hold whole sentences, filter speech, or replace Live’s voice. This cannot correct unwanted narration or words that Live never generated.

Click a voice request to see the **full channel message**. **Copy message** copies that text. Expand **Channel notification JSON** for the content and metadata sent by the channel. Once Claude's `UserPromptSubmit` hook arrives, the inspector shows the captured prompt and checks that its contents match the sent message. Until then, delivery is not presented as verified receipt. A mismatch is shown explicitly.

In Developer mode, a request's details also list **Jev checks of these words**: each check Jev made of the request (the instruction check and the hand-off audit), with its time, scores, outcome and the words it judged. A request is outlined in purple when Jev learned an instruction from it or doubts it needed the agent (needsAgent below 0.4).

Each request carries the voice conversation from the end of the previous request to your latest words, in the order it was said, one line per speaker until the other speaks or they pause (words GPT Live transcribed from stretches where it heard only silence are left out, and logged as `bridge.unheard_transcript`): yours marked `user:`, Live's marked `voice assistant:`. It is built when it is sent, so words of yours that stayed with the voice go with the next request that goes, before the words that follow them, and nothing goes twice. A one-sentence note at the top tells the agent that the request is in your lines and Live's lines are context. Speech from before the previous request went with it and is not sent again. The bridge does not rewrite transcription mistakes; the inspector shows what was actually sent.

The timeline remains available across page reloads while the launcher is running. It starts fresh with a new launcher. All hooks remain visible. The Context to Live row shows actual sends and acknowledgments separately from hook receipt, so delivery delays are visible.

## Adjusting the conversation

There is one speaking policy, at the end of the startup prompt: listen during routine work; speak when Claude needs your decision or finishes its response with a useful outcome. Explain what is ready, how to use it, and an important limitation when relevant. Finishing a response does not by itself prove the task succeeded. To change it, append an instruction (see [Add instructions to Live](#add-instructions-to-live)), for example “Speak only when I address you.”

Your spoken requests and added instructions take priority over the default: asking a question, changing topic, or asking Live to stop discussing something should lead the conversation. Claude’s observations are background reference material. Live decides whether an unsolicited update is useful; the bridge does not schedule speech cues or promote progress into commentary. The prompt asks Live to finish its current thought despite new observations, while yielding to you. These are model instructions, not a guarantee of exact spoken behavior. The bounded feed and lifecycle-aware prompt are tested together; exact spoken wording remains model-driven. Input ASR can still produce spurious text during silence, so recorded input audio is the source of truth when diagnosing interruptions.

**Learning your standing instructions (the instructions feature, on by default).** With `TYPESAFE_API_KEY` in `.env` or your environment, the companion asks Jev (TypeSafe's judgment API), in the one reading it makes of your words (each time you finish speaking, or when they reach the harness because voice ended): is it an instruction to the voice companion about how to behave toward you from now on, such as "don't read file paths out loud", rather than a task, a one-off "stop" or talk about the tool's design? When it likely is, a one-off run of the same harness (its non-interactive mode, no tools, no saved session) writes the instruction your words amount to, or finds none, or finds one in force that already says it; it also names the instructions in force that the new one takes the place of, which are then removed, so the list holds what you want now rather than every version of it; your own words stay in the log, and if the harness can't be run they are kept as the instruction. The instruction is added to this companion at once under an ID such as I3: the running voice session gets it right away and later voice sessions start with it. The page plays a short three-note sound and lists what was added in one table that scrolls, newest first, with a **Remove** button. You can also ask by voice ("forget the thing about short answers"): Jev finds that you want one gone, the same one-off run says which, and the voice tells you it is removed; an instruction is removed without another taking its place only when both read it that way. Removing it tells the session it is in force in to disregard I3 (an instruction already given can only be countermanded): the running one, or the stored one Resume voice continues; later sessions leave it out. Any page of the companion lists them and can remove them. Every addition and removal is recorded in the run's log with Jev's scores. The instructions stay with this agent conversation: after restarting `fdc` on it they're listed again, and new IDs continue. A private log of learned instructions (`.runs/learned-instructions.jsonl`) is kept for Jev's tuning, when that is on. What you said goes to TypeSafe with each reading, with what Jev reads it in (below; about 0.2 s, fractions of a cent); without the key nothing is sent. Replayed on 869 recorded utterances, it added 20; against the 291 labeled by hand, it caught 14 of 24 lasting instructions and added nothing that wasn't an instruction.

**How agent updates reach Live (advanced).** Updates wait while you talk and for a moment after, gather into batches, and heavy tool work in a batch becomes one line. The settings and what each one costs and buys, measured on real sessions, are in `src/core/tuning.ts`; override them with `FDC_TUNING` as JSON, for example `FDC_TUNING='{"compactTokens":3000}' fdc claude`.

**What Jev reads (with Jev).** Your latest words, in the same context as the voice: the latest 14 KB of what GPT Live had heard and been told before them, word for word as it got it (`src/core/perceived.ts`): its startup input, each update fdc sent it (Claude's work as the feed sent it, one line for a burst of tool work included; what the page shows; what the voice tool did), and the conversation, transcribed. It continues across Standby wakes, resumes and restarts of fdc as far as GPT Live's own context does: a fork of the last voice session continues it, a new session starts it again. Jev also reads your instructions to the voice in force, as GPT Live has them, which hold for its readings too ("don't send questions you can answer"), and the same account of who does what that the voice is given (`src/core/roles.ts`).

**Every Jev call is recorded (with Jev).** One line per call in the run folder's `jev.jsonl` (owner-only, local; `src/core/jev-audit.ts`), written once fdc has acted on it. It holds what fdc asked, as configured (Jev's address and model, how long fdc waited, the features on, and the likelihood from which each answer changes what fdc does) and exactly as sent (the state Jev read and the questions); Jev's answers as returned, or why there were none; and what fdc did with them: for the turn's request made as you finished speaking, the voice tool's own actions (sessions, the instruction learned, the settings changed, the goal set or ended, what it did on the page); for the same request made once the voice's reply was in (`made` says which of the two a line is), whether your words were sent, waited for the rest or were kept; Standby, for the quiet's reading; the page command for the voice's words, with each step after it and the command run instead when the first had nothing to do. The request ID ties a call to `events.jsonl` (whose `jev.read` line carries the call's ID) and to the hand-off audit, so any decision can be checked, or asked again exactly as it was.

**Every action on the page is recorded.** One line each in the run folder's `page.jsonl` (owner-only, local; `src/core/page-audit.ts`), written where every page action passes (`src/core/stage.ts`): who acted (Jev reading the voice's sentence, or your request (`asked`); a phrase the voice said, the ring following its words, a switch of tabs, the agent's own browser tools on that tab, your own move), why (the words, and the Jev call that chose the command), each command with what the page answered (it ran, had nothing to do, or failed), and where the page and the ring were before and after. What GPT Live was then told about the page follows on lines of its own, word for word, with the action it belongs to. Nothing in it changes what is sent or run; it only records.

**Jev's optional features.** Delegation, the page and forks (below) are core. Three more are optional, each on or off for a session with `--features` (or `FDC_FEATURES` in `.env`; the command line goes last): a name turns one on, `no-` before it turns it off, and the others keep their defaults, as in `--features no-instructions,orchestration`. **instructions** (on): Jev adds your standing instructions to the voice and saves them. **configuration** (off; `FDC_JEV_TUNING=1` still turns it on): Jev changes the voice's settings to fit your instructions. **orchestration** (off): Jev turns the voice of your running sessions on or off when you ask. The voice and Jev are told only what the features on do.

**Who passes your requests on (with Jev).** With `TYPESAFE_API_KEY`, GPT Live passes nothing on. Jev reads your words in one request that asks everything the voice tool decides about them: whether they need Claude and whether you've finished saying them, which command of the open page does what you ask, your goal (what you asked to be shown, taught or walked through), what your instructions to the voice keep from Claude, and, with those features on, a standing instruction to learn, the settings that fit and sessions to turn on or off. It reads the conversation as GPT Live got it: your words, the voice's, and what fdc sent the voice (Claude's work, what the page shows, what went to Claude). The request is made twice for each turn, the same both times but for what has happened in between:
- **As the voice begins to answer you** (with more than a "mm-hmm" or "'kay"), or GPT Live asks to pass your words on: from this one the voice tool does what you ask of the open page, when a command of it does that (see Present a page). The page should not wait for the voice to finish talking.
- **Once the conversation has gone quiet:** neither you nor the voice has spoken for 1.5 seconds (`quietMs`, yours to choose, like the Standby window). This one reads your turn whole, with everything the voice said in reply, and decides the rest: your words go to Claude, wait for you to finish, or stay; your goal is kept; sessions turn on or off; how the voice behaves is adjusted; a standing instruction is learned. The voice answers whatever it can with moderate confidence, from what it knows and what it was told, and asks when in doubt about what you mean, so its reply shows Jev what it could handle; by then the request also says what ran on the page. Work goes to Claude whatever the voice said, and so does anything you ask of the page that none of its commands does, or a complaint about how it responded, with a note to extend the page's controller. So does whatever the voice's reply leaves with Claude: that it doesn't know, that Claude should check or make something, a check or a fix it promises but can only talk about, or a page it says it shows that nothing moved. Being shown or walked through something is the voice's, never Claude's. Words your instructions to the voice keep from Claude ("don't delegate", "take the order yourself"), once kept, stay kept, as do words the voice tool carried out on the page (neither is handed to Claude when voice ends).
- **When only the voice spoke:** once the conversation goes quiet again, what the voice said is read the same way. When it says what Claude should do, whether you asked for it or it judges it would help you (a drawing of what it is explaining, a figure only Claude can look up, a control the page lacks), that goes to Claude with what was said before it; the voice is told it went, waits, and presents what Claude makes once told it is done. Its other words (an answer, news of Claude's work, a question to you) send nothing.

Until Nov 18 everything but the page was decided as soon as your turn ended, often on a fragment of it (GPT Live's "'kay" while you paused mid-sentence ended it, and your goal became ". I"), and whether your words went to Claude once the voice's reply had said ten words past its acknowledgments or paused 0.9 seconds: a median of 7 words of the reply. GPT Live, which asks to pass words on untold and then waits, had said only "I'm checking that" by then; Jev read that as the voice handling it, the voice was told to answer by itself, and it guessed, or the words waited until you asked for them to be sent ("Whenever I explicitly ask it to send things, this is a very clear sign that it was a failure", Nov 18). Measured on the 402 turns of Nov 17 and 18, a request that goes is now decided a median of 3.8 seconds after your last word (4.5 before), having heard 12 words of the voice's reply instead of 7. On the 671 recorded requests of Nov 2 to 18 that went to the agent, labeled by blind judges, the new reading of each turn, with all of the voice's reply, still sends 370 of the 414 requests for work (365 before) and 98 of the 123 questions (91), and 100 of the 134 that were never for the agent (102); of 300 turns that stayed with the voice, 88 now read as needing Claude (83). These replays use GPT Live's replies as recorded, when it still waited after asking; it is now told at once to go on.

Until Nov 17 the two moments asked different questions (the voice tool's own actions, then whether your words go to Claude). Asked together, Jev's answers shift a little: put both ways to 200 recorded turns of Nov 6 to 17, whether words need Claude came out .03 lower on average in the one request, so they now go from a likelihood of .35 instead of .4, which leaves as many over the line as before; what was sent, kept or left waiting then differed for 8 of the 200 turns (five more toward Claude, three away; asked the same way twice it differs for 3 of 300), and what the voice tool would run on the page for 8 (three of them another command for the same place). The questions of a turn's two requests were made the same on Nov 17. Two other kinds of request stay apart, each only about the page's commands: one for each sentence the voice says with a page open (which command shows what it is talking about), and one after each command that ran (whether another must follow). The quiet after the voice has spoken has its own (Standby), as do the settings when your instructions change or voice starts.

What goes to Claude is everything since the last request, as the conversation record has it: your words, the voice's, and what the voice tool told the voice meanwhile, so the context goes with it. Claude's own events, which the voice is sent too, are left out: Claude has them, and they took most of a request's room. Words that need nothing from Claude stay with the voice, and go with the next request if one follows: if the voice then says Claude would have to look, that goes at the next quiet, with them. While Claude is in the middle of a turn, Jev also reads whether your words must reach it now or can wait: what must is steered into the turn, and what can wait is held until the turn ends (`src/core/outbox.ts`), as the agent itself reports its end, or until it has shown no sign of work for three minutes (a turn interrupted in the agent's terminal reports no end); One request at most waits for a session: what you ask meanwhile that can wait too joins it, and it goes as one message, as if cut once from where the first began; if you then say something that can't wait, all of it goes at once, as one request, in the order you said it. The same holds while a session isn't connected yet (a fork starting up). For a few seconds after a request has gone, words that add nothing to it (an "okay", the end of the same sentence) stay with the voice. GPT Live is told which of your words went (or are held) the moment they are handed to Claude, and what is on screen; Jev reads exactly that, with nothing of its own beside it, so it knows what went before it reads again. GPT Live asking to pass your words on sends nothing: the page is read then, as when it begins to answer, and GPT Live is told at once that nothing is sent yet and to go on with its reply, answering what it can and saying plainly what only Claude can do; what it then says is read with your words at the quiet. It then hears what came of them: that they went, that they wait for you to finish, or that nothing went and why (it answers them itself). (OpenAI's API has no way to turn GPT Live's own delegation off, and it asks without being told to. From Nov 14 to 17 its asking sent your words as well: on Nov 17, after "don't delegate", 10 of the 12 requests that still reached the agent were GPT Live's asks. Its 186 asks of those days, read again as Jev alone would have read them: 134 go to the agent anyway, 106 at once and 28 once you have finished speaking; 13 are read again with what you say next; 39 stay with the voice, most of them page moves, orders, walkthroughs and questions the voice went on to answer, and two to four that look like work. A request GPT Live would have passed on at once now waits for the conversation to go quiet like any other.) Without the key, GPT Live passes requests on as before. Measured on 284 recorded voice sessions labeled by hand, split into sessions to tune on (170), to choose on (56) and to check once (58), with the voice's replies written by a stand-in that follows its new instructions: on the 58 held-out sessions (262 requests that needed Claude, 84 stretches of talk that didn't), GPT Live delegating itself got 64.7% of moments right, the single reading this replaced 55.2%, and the two readings 61.8%. They sent a request before you had finished 48 times (GPT Live 51, the single reading 87), kept 57 stretches of talk from Claude (54, 40), lost 2 requests (4, 0), and sent 55 more than 10 seconds after you'd finished (37, 24): waiting for the voice's reply costs a few seconds. Every turn is recorded with what came of it (passed on, kept, sent because voice ended) and Jev's judgment, in `.runs/delegation-audit.jsonl` (owner-only, local): the kept ones are where lost work would show. Jev's checks of each request are shown in Developer mode, in that request's details on the Requests track.

**Turning sessions on and off by voice (the orchestration feature, off unless turned on).** With `TYPESAFE_API_KEY` and `--features orchestration`, as you finish speaking Jev also reads your words against the companions running now, each as the page's list of running companions shows it (folder, harness, session ID and state, and what hovering it shows), in the same check (about 0.2 s). "Switch to video-editing", "turn on video-editing too", "turn off the six two zero one" (a session ID's first characters) or "stop listening here" turn those companions' voices on or off: one turned on starts voice in its page (Resume when it has a conversation), and this one goes off only once another is on, so you're never left without a voice. Several can be on at once; each hears you and passes your requests to its own harness. GPT Live is told what changes; whether your words also go to the harness is the job delegation's to say, so words that also ask for work still reach it, and the sessions change too. A session you name that isn't running changes nothing; GPT Live is told which ones are. If Jev is slow or fails, your words reach the harness. The companion to turn on needs its page open on this computer (the fdc tab loads every running session's), with the microphone allowed and the tab clicked since it opened (Chrome allows the microphone and sound only then). Each page reports both, so Jev and GPT Live know which sessions can be turned on, and a session that can't is reported at once with the reason; the companion list shows it on hover.

**Jev tuning those settings (the configuration feature, off unless turned on).** Two kinds of setting: most Jev fits to what your instructions and words call for; a few are your own choices, made from measurements (the quiet window, and how sure Jev must be for Standby at once or for a fork), and change only when you ask for that setting itself. With `TYPESAFE_API_KEY` and `--features configuration` (or `FDC_JEV_TUNING=1`), whenever your instructions change (one Jev learned, one you added or removed), when you start voice, and in every reading of your words, Jev reads your instructions, with those it learned in your earlier sessions and what you just said, and picks a level for each setting from what that level costs and buys; with your words, it keeps the current levels unless they ask for a change, and a setting changes only when Jev clearly prefers another level (by .3: on 150 real turns, every other change it picked was a near coin toss). The running voice session takes the change at once, and the page lists it in the same table as the instructions, with a **Revert** button: reverting puts the setting back to what it was before that change and keeps it there, since Jev leaves alone a setting you set yourself. Without it, nothing about the companion depends on Jev.

**Questions asked aside, and whatever you ask a fork for, go to a fork of the session.** With `TYPESAFE_API_KEY`, a question you turn aside to ask (a clarifying question, something you want explained or looked up for yourself: "what does that mean?", "why can't we…?", "walk me through that") goes to a fork of the agent's session instead of its main session, and so does anything you ask a fork for by name ("fork this", "branch off and rerun those"): Claude's own `--resume <session> --fork-session`, Pi's `--fork <session>`, Codex's own fork of the thread, Hermes's own branch of the session (only between its turns: [Use Hermes](#use-hermes)), in a new terminal window (iTerm or Ghostty when you run fdc in them, Terminal otherwise). It makes no difference whether the agent is in the middle of its work or idle (until Nov 18 a fork opened only while it worked). The fork knows everything the main session knew, answers, and the voice follows it; the main session stays as it was, keeps working if it was, and you don't hear its work meanwhile. Anything else to be done or executed is main work and stays in the main session, also on another topic or "in the background". Jev decides, in the reading that sends your words (so a fork opens only for words that go to the agent), on its question "do the latest words belong in a fork: do they turn aside to ask something, with nothing asked to be done, or ask for a fork?". How sure it must be is the setting `forkFrom`, from 0 to 1 (0.5; set it with `FDC_TUNING='{"forkFrom":0.7}'`, and with Jev's tuning on, Jev moves it when you say it forks too much or too little): on 671 recorded requests, 317 made while the agent worked and 354 while it was idle, 0.5 gave 102 of the 123 that belong in a fork one and sent 40 of 414 requests for work to one too (most of them questions about the work or pushing back on it); 0.7 gave 78 a fork and sent 13. The three recorded requests that asked for a fork by name score 0.72, 0.84 and 0.94. Forks are always on: Claude Code, Codex and Pi can all fork.

A fork doesn't last. With a fork open, a follow-up question stays with it; words that are no question move the focus back to the main session when you have left the matter ("okay, got it", turning to the main work), or as they are sent to the agent (work goes to the main session). An "okay" while the fork's answer is still on the way doesn't count as leaving. The focus also comes back when the conversation goes quiet after the fork has answered (as voice goes on Standby), when you close the fork's window, or when the fork hasn't started within a minute. Claude Code asks about its development channel in the new window before it starts; fdc answers that for you (the fork runs under `expect`, which sends Enter once the question appears and passes everything else through), so you never have to go to that window. Without `/usr/bin/expect` on the computer the fork waits there for your Enter, as it used to; a request the fork hadn't taken then goes to the main session. Each fork is named after the session it forks, then "fork" and when it was made, in local time: a session called `data` gets forks like `data-fork-2026-11-20-1432` in the agent's own list of sessions (Claude's `/resume`, Codex's and Pi's session lists, agy's conversations). The session's name is the one the agent shows: yours (`--name`, `/rename`), or the title the agent made up for it (Claude's and agy's); a session without one, as Codex's are unless you rename them, gives the start of its ID (`019a2b3c-fork-…`). Each agent names the fork its own way: Claude and Pi with `--name`, Codex with its app server's `thread/name/set`, agy through its language server, all as the fork is made. On the way back fdc stops following the fork and closes its window: the agent there is hung up on, as closing the window by hand would (its conversation is saved, so you can resume it), and then the window itself goes (in Terminal or iTerm by AppleScript, by its terminal; Ghostty closes it as the agent ends). A window whose agent won't end within a few seconds is left open. The next question aside opens a new one. When fdc itself stops with a fork in focus, its window stays. The conversation record carries a `<fork started>` line where the fork began and a `<fork ended>` line where it ended, and each session reads the record as it is: the fork's first request shows where it began, and the main session's next request carries everything since its own last one, the stretch that went to the fork between the two tags included, then your new words. One fork at a time. Each fork has its own folder in the run (`fork-1`, …) with its launch script, hooks and channel, on routes of its own (`/fork/1/hook`, `/fork/1/channel`, `/fork/1/pi`).

**Preferences about the companion itself (with Jev).** Your preferences and frustrations about how the voice behaves ("stop waking up for every little thing", "don't pause so quickly") are read like everything else. When Jev's check is sure your words are about that (.85: on 226 real requests none of the work requests scored that high, while plain preferences scored .85 to .93), GPT Live is told to follow them, and Jev's instruction learning and tuning take it from there (Jev is asked this only while one of them is on); the job delegation keeps them from Claude when they ask nothing of it.

Open **GPT Live prompt** beneath the sliders to read the startup instructions. Before connecting, it previews the next session. During or after a connection, it preserves that session’s startup text. The base prompt and the speaking policy are in `src/core/prompts.ts`, worded from the agent adapter's profile. Workspace/history, the one-time welcome, and later context appends are supplied separately. The browser page is the **voice companion dashboard**, and its Gantt chart is the **live session timeline**.

**Microphone** chooses the input device. **Chrome default** follows Chrome's own microphone setting. Device names appear after Chrome first grants microphone access. The choice is remembered in this browser and applies the next time you click **Start voice**; it is locked while voice is connected, so use **End voice** before switching. If the saved device is unplugged, the list shows Chrome default until it returns.

**Mic threshold** gates the actual microphone samples before they reach Live. The default is 0.8% RMS amplitude; zero disables it. Whisper below the threshold and, once any earlier word tail ends, Live receives digital silence and the operator-audio track stays empty. Lower the threshold and the same whisper passes through and appears on that track. The connection keeps sending silent frames while the gate is closed to keep Live’s clock running.

After speech crosses the threshold, a **300 ms hold** captures quieter word endings. Those quieter samples are sent and shown on the Gantt. Changing the threshold resets the previous hold; mute remains immediate. Chrome is requested to disable automatic gain adjustment so it does not automatically boost a whisper above the gate. The meter shows captured sound before the gate, and the label beneath Mic threshold says **Passing audio to Live** or **Gate closed · sending silence**. Mute silences both recorded microphone tracks.

Quiet speech that already passed the gate is boosted by up to four times before it reaches Live. Loud peaks reduce that boost immediately to avoid clipping; it then recovers gradually. This happens after the gate decision, so below-threshold noise still sends silence. The operator track measures the boosted signal, while the microphone recording preserves the original level.

Chrome carries microphone and speaker audio through **WebRTC**. Its native receiver handles decoding, network jitter and continuous playback; the companion does not schedule or splice speech chunks. The noise gate runs before the outgoing microphone track. The playback timeline and recording measure the decoded speaker track, including receiver delay. This cannot reconstruct words missing from the incoming audio. End voice stops playback immediately.

**Input ASR** is Live’s own transcription output. We do not run an extra recognizer or send this text back to Live. The bridge reads your turns in it (with Jev) and assembles requests from it. It can contain spurious text even with silent input, so inspect the audio recordings when auditing it.

## What the companion follows

Claude's hooks are the main observation path. Hook text, tool inputs, completed results, edit patches and errors are forwarded, filtered as described below. Base64 data, such as images, PDFs and audio, is replaced by a note of its size, since the text-only context cannot view it. The complete original payload stays in the local hook log and Claude-hooks inspector. Known connection credentials and recognizable API keys are redacted. Hooks, including assistant messages from `MessageDisplay`, go to GPT Live as quiet background context. The companion answers your questions from that context. Live chooses what to say from that context under the conversation prompt. There is no progress timer, speech-cue queue, or commentary generated from Claude hooks. The bridge also sends commentary for the one-time welcome and a brief confirmation after a voice request is successfully sent through Claude’s channel. This confirmation is always on, bypasses the hook backlog and is sent once per request. It confirms delivery, not that Claude has started or finished the work. Acknowledgment from the API does not guarantee that the confirmation was audible.

Claude responds normally in its terminal. The channel has no acknowledgment or reply tools; its only job is to deliver spoken requests into the conversation. Claude treats channel messages as external input: in 34 real trials of a spoken request arriving mid-turn, it acted on 15 and questioned whether 24 were really yours ("that request came through the voice channel rather than from you in this chat"). So when Claude's prompt hook reports a voice request this companion delivered (matched by its message ID), the hook adds one note to Claude's context: the message is your own speech, transcribed by the voice companion you started with the session, to be treated as if typed. With the note, Claude acted on 28 of 30 (the other two accepted the request before the trial ended) and questioned none. Channel messages the companion did not send get no note, and the hook adds nothing to any other event. A request marked **Delivered to channel** has been sent; **Received by Claude** means its prompt hook was observed. Neither status means Claude completed the work. Follow Claude's observed activity and results for progress.

The bridge saves every original observation locally. Assistant text from `MessageDisplay`, typed prompts, and restored user/assistant transcript text are sent in full. `Stop` is not sent, because its text repeats what `MessageDisplay` already carried; the turn state on later observations shows that the turn finished, which does not mean its program was verified. A voice request that comes back as Claude's prompt is sent as a short frame, since GPT Live already has it. Every forwarded observation keeps its hook name and Claude's turn state.

One table in the adapter decides the rest ([Claude](src/adapters/claude/context.ts), [Codex](src/adapters/codex/context.ts), [Pi](src/adapters/pi/context.ts)). Each row removes an event or fields, or truncates fields to a number of characters, keeping their start and end. For Claude, whole files (Write's content, an overwrite's patch, the file before an edit), the text of a file read and Bash's stdout keep their first and last 600 characters; commands and stderr are always whole; PDF pages and connection bookkeeping are removed; `PostToolBatch`, which repeats each `PostToolUse`, is not sent. Anything the table does not name is sent whole. A tool record still over about 1,200 tokens arrives with the note "large result, shown untrimmed": that marks a gap in the table, and GPT Live may mention it. Identical repeated bodies refer back to the earlier hook. Exact original code and logs remain available in the raw hook inspector.

Observations go to GPT Live in batches. The first waits a second, each further one adds a second, and a batch never waits more than ten seconds. While you are talking, and for two seconds after you stop, the batch keeps waiting, still within the ten seconds; a batch already going in pauses the same way. That keeps bursts of agent work from landing while GPT Live listens and decides whether to pass your request on. Requests, completion, errors and permission events skip the wait for more updates, but not the wait for you. Your microphone level (after mute and the noise gate) tells the bridge you are talking; pages that send no levels fall back to GPT Live's transcript of your speech. When a batch's tool calls and results add up to more than about 900 tokens, they become one line saying what ran, such as "[Claude made 3 Bash calls, 1 Read call; their details are omitted]"; the agent's own messages, failures, prompts and turn ends always arrive whole. The bridge preserves observation order and does not drop whole events or hold new hooks behind pending acknowledgments. `events.jsonl` retains the originals; `context.prepared` records the derived text, each record's size and receipt time, and how many tool records a summary line replaced. Bulky tool fields are reduced before delivery, while assistant prose remains complete.

Appends respect the API's 500-token limit and preserve send order. Individual fragments do not wait for individual acknowledgments; actual socket backpressure can delay writes. The dashboard shows locally waiting hooks, pending appends, and estimated backlog separately. That estimate is informational, not a delivery gate or an API guarantee. API acknowledgments estimate context injection, not comprehension. Only your speech holds agent context, for at most ten seconds. Configuration changes and delivery confirmations bypass the background feed. On a voice restart, saved history is restored through the same path after the initial history prefix. An append failure ends voice with an error rather than silently continuing with stale context. Local hook requests have a 32 MiB transport limit; oversized events are reported.

The launcher registers passive lifecycle hooks, including tool batches, subagent activity, permission events, and compaction. `WorktreeCreate` is excluded because registering it replaces Claude's own worktree creation. `FileChanged` forwards events for files configured in Claude's watch list; it does not automatically watch every file. Tool hooks already describe changes made through Edit and Write, plus the commands and results of Bash. See the [Claude hooks reference](https://code.claude.com/docs/en/hooks) for watch-path configuration and event availability. Use a current Claude Code release; this flow was tested on 2.1.270.

Hooks report tool operations at their boundaries. A running command's stdout normally arrives with its result, not as a continuous byte stream. Unsent terminal drafts and private thinking are not part of this feed.

## Present a page

When Claude shows you a page in Chrome (a diagram, a deck, a report), the voice presents it, and the page follows what it
says, without waiting for Claude. You just talk: ask about something, or to see it, or to be walked through, and the
voice shows it. With Jev, each sentence the voice says (bare acknowledgments aside) is read beside the page's commands:
the command that shows what it is talking about runs, and if more is needed, the page is read again and the next runs,
up to four steps (a section, then a control of a part in it that only shows once the part is on screen, then a row in
its grid). A part's name after "let's look at" moves it at once, without that reading. The voice never tells you what
to say to move it. What the page can't show yet goes to Claude, to add; changes you ask for along the way ("make its
text shorter") go to Claude as usual.

**The voice works the page for you.** When the page is something to use rather than read (an order form, a board, a
game) and you ask for something its controls do ("make it large, with oat milk", "add it and place the order"), the
voice tool does it as you finish asking: Jev reads your words beside the page's commands, the one that does the first
part runs, the page is read again, and the next runs, up to eight for one request, until what you asked for is done
(each takes about a fifth of a second, plus the page's own time). The voice is told what was done and what the page
then shows, and nothing goes to Claude unless you asked for more than the page can do. Only what you ask for: a remark
about the page, a question, or "walk me through it" (the voice leads) runs nothing. Until Nov 17 your words reached
the page only through the voice's reply, so "Sure." to an order of five settings ran nothing and Claude made the
changes itself, in 5 to 10 seconds each. The voice is told the page's own description and what all its controls do
(up to 6,000 characters; Jev reads every command), and after each change the controls that are new.

When you ask to be shown, taught or walked through something, that goal is kept apart from the page: the voice is told
it, and what has been shown for it, through your questions, pauses and edits, across Standby and new voice sessions,
until you drop it or ask for something else. A walkthrough of several parts goes on while you listen: once you and the
voice have both been quiet for 6 seconds after it moved the page, it is told to go on to the next part. It stops when
a cue brings no move (the walk is done) and waits after your question or pause until it moves the page itself again. When you scroll or click the page yourself, the voice is told where you
are once you stop (fdc reads where you are every 2.5 seconds while voice is on).

The page's controls come from its structure (headings, sections, slides, read like a screen reader would) and, for
anything interactive, from a small controller Claude writes beside the page following [STAGE.md](STAGE.md), in its own file
it grows as you ask for more. Every agent learns this from fdc's instructions in its system prompt, from the start of
each session, new or resumed (see [src/adapters](src/adapters/README.md)). One highlight shows at a time: fdc's ring around a part it moved to, or the page's own
highlight after one of its commands. This needs
[Open Claude in Chrome](https://github.com/noemica-io/open-claude-in-chrome), the browser tools Claude uses: fdc reaches the page through the same
connection. Without it, page requests go to Claude like any other.

## Approvals and attention

By default, approve tools and respond to Claude's permission prompts in the terminal. The companion can tell you that attention is needed, but it does not approve tools for you. To launch Claude with tool permission checks disabled, pass `--dangerously-skip-permissions` as shown below.

If Claude asks a question, you can answer by voice or in the terminal. Keep the terminal visible so you can inspect changes, commands, and any prompts that require direct interaction.

## Pause or stop

- **Mute microphone** stops sharing your microphone input. Voice stays connected and billable. Click **Unmute microphone** to speak again.
- **End voice** closes the paid voice connection. Claude stays open and can continue working.
- **Record a note** records a voice note of your own, for labeling how fdc did: the microphone the voice hears pauses while you speak it (GPT Live and Standby get silence), then comes back as you left it, muted or not. Click **Stop note** to end it. Or hold **right ⌘ and right ⌥** together, anywhere on your Mac: the note records while you hold them, with a sound as it starts and as you let go. Each note is an audio file in the run's folder (`notes/note-1.webm`, …) with its start and end on the run's clock in `notes.json`, and a bar on the timeline's **Your notes** track. Nothing of a note reaches the voice, Jev or the agent. The keys need Input Monitoring for the terminal app running fdc (System Settings › Privacy & Security); fdc builds their small listener once with the Command Line Tools' `swiftc`. With several fdc running, the one with voice on records, else one with a page open. `FDC_NOTE_HOTKEY=0` turns the keys off.
- **Resume voice** (shown once there is a conversation to continue) picks up where voice left off. When OpenAI stored the last voice session, voice continues it (a fork: GPT Live keeps the whole conversation, its instructions, and catches up on Claude's work it hadn't received). A session that dropped can be forked too, about 8 seconds after it ended, once OpenAI has stored it. Otherwise (storage off, a fork refused, or the automatic reconnect right after a drop) a new session starts with the spoken conversation's text: the newest operator and GPT Live turns that fit in GPT Live's startup limit (128 messages, 8,192 tokens), beside the usual startup context. This also works after restarting `fdc` on the same conversation (see [Resume a conversation](#resume-a-conversation)); stored sessions can be continued for 30 days.
- **Start fresh** (or **Start voice** when there is nothing to resume) opens a new connection without the earlier conversation. Its startup context holds the most recent observations retained by this launcher, including work performed while voice was off, within a fixed size limit. Longer records are shortened to their start and end. Earlier history is not re-sent; it stays in the local log. Only observations that arrive after the connection opens are sent as they happen.
- Exit Claude in the terminal to stop the whole application.

Closing the companion tab also closes its voice connection. A disconnected voice session does not erase Claude's conversation.

## Standby

When the conversation stays quiet, voice goes on **Standby**: GPT Live disconnects and its billing stops, but voice stays on. The page keeps your microphone open on this computer, sending nothing anywhere, and fdc keeps following Claude. Two soft falling notes mark it, the page says **Standby · speak to wake it**, and the timeline shows Standby as a gray band across every track.

- **What counts as quiet.** Everything in the conversation has a price in one currency, nothing privileged: each tenth of a second of your voice or of GPT Live's audio 20, Claude's events by kind (a tool call 1, each display batch of a message 10, a finished or failed turn 50, an approval request 100), and requests passed on (100). Each counts for exactly the quiet window, 60 seconds; when everything from the last 60 seconds is worth less than 50, voice goes on Standby: it keeps drifting toward Standby, and only activity worth the threshold holds it off. A request still on its way to Claude keeps voice on.
- **Adjustable startup settings.** Set `FDC_TUNING_DEFAULTS='{"wakeVoiceMs":300}'` in .env to start each launch at 300 ms and allow spoken changes with configuration enabled. Spoken changes apply for the session. Values in `FDC_TUNING` take precedence and stay locked.

- **What wakes it.** Your voice, once it has gone on for a second (`wakeVoiceMs`, 1000) without a pause longer than half a second: sound that repeats at a speaking pitch, so chewing, typing or a knock on the table don't count. While it lasts you hear it being picked up: three soft notes, one for each quarter of the way, climbing to the note voice wakes on (nothing sounds for less than a quarter of a second of voice), and the page shows it beside the microphone level. Until Nov 17 a third of a second of voice anywhere in the window woke it: on five recorded sessions, one such wake in five (22 of 103) was for a video playing, other people or noise, and a second would have left 13 of those 22 (two seconds 5, at the price of waking a second later; the default for a day, until the operator halved it). A short remark no longer wakes it. And from Claude, through the prices above: finishing or failing a turn (Codex and Pi too: their reply comes as one message, which with a turn worth 30 didn't wake it), an approval request, or a request. As it wakes, the page plays the start sound's first note, then again softly while voice reconnects and your held words go in; then the whole start sound. **Wake now** wakes it at once.
- **Nothing you say is lost.** On Standby the page holds your microphone: when voice wakes, it keeps what you said from where you started talking (back to your last pause of a second and a half), and everything you say while voice reconnects, however long that takes. Once connected, that audio goes to GPT Live first and your live microphone follows behind it, catching up at your pauses, so GPT Live may answer a few seconds later than usual, about as long as voice took to reconnect. Claude's updates wait until GPT Live has heard you.
- **The conversation continues.** A wake resumes the paused session, as Resume voice does: a fork, so GPT Live keeps the whole conversation and everything it was told, catches up on Claude's work, and isn't greeted. What changed while voice was paused is told to it as conversation: the page on the stage as it is now, and any instruction learned since. GPT Live's own instructions hold only what never changes (fdc's and your learned instructions), since a fork keeps the instructions its first session started with. When GPT Live trims a full context (past 90% it keeps those first instructions and about 8,000 tokens of the rest), fdc tells it the page and your instructions again. A resume takes longer the fuller the context, and you wait on it: 2 seconds under 10%, 5.5 at 20-30%, 10 at 50-60% (the median of 191 wakes), against 1.7 for a new session however long the conversation; once started, GPT Live answers as fast either way. So past 20%, or after fdc itself was updated, a wake starts a new session instead, holding your instructions, the conversation's text and the page. If a resume doesn't start, a new session takes over on the same microphone, and wakes start afresh for the next 10 minutes. Either way, what Claude did meanwhile arrives as it would have live, and GPT Live reports what its speaking rules call for.
- **Ending it.** **End voice** works on Standby too; what you said that wasn't passed on goes to Claude, as when voice ends. Turning a session off by voice ends its Standby; turning it on wakes it.
- **Settings.** The window and the threshold are `standbyAfterMs` (20000; 0 never goes on Standby) and `wakeThreshold` (50); how long your voice must last to wake it is `wakeVoiceMs` (1000), yours to choose like the window; the prices are `speechPrice` (20), `liveSpeechPrice` (20), `toolPrice` (1), `promptPrice` (1), `messagePrice` (10), `turnEndPrice` (50), `failurePrice` (50), `approvalPrice` (100) and `requestPrice` (100). The defaults are the ones chosen in the Standby sandbox on recorded conversations; the window was 60 seconds from Oct 28 to Nov 14, 15 until Nov 16, and is 20 since, the operator's choice together with Jev's reading from 0.5 (below). After a quiet of a minute or more the next one gets 5 seconds instead (`standbyQuickMs`, `standbyQuickAfterMs`), and Jev can put voice on Standby as the quiet begins (`standbyFrom`, below). With Jev's tuning on, Jev chooses each of them from your instructions and words, reading what each level was measured to cost and buy (`src/core/tuning.ts`); the quiet window and the two scores Jev decides by (`standbyFrom`, and `forkFrom` for forks) are your own choices, and Jev changes those only when you ask for that setting itself ("go on Standby less eagerly", "set the Standby score to 0.7"); you can set any of them with `FDC_TUNING`, for example `FDC_TUNING='{"standbyAfterMs":30000,"speechPrice":10}'`, and Jev then leaves those alone. Replayed on 181 real voice sessions (59 hours): someone was speaking 46% of the time, so Standby can save at most about a quarter; with a 15-second window it saved 21% overall with about 18 wakes an hour (3 of them noise), and most of one session in which the operator stepped away; with the 60-second window, 8% with about 3 wakes an hour.
- **Developer mode** lists every setting with its value, its default, who set it last (the default, `FDC_TUNING`, or Jev and when) and what each of its levels does, and every change in this run.

**Standby on Jev's word (with Jev).** The quiet window waits the same for every quiet. Once the conversation has gone quiet after the voice has had its say (2 seconds after GPT Live stops speaking, or 6 after you do if it gave no answer), Jev reads it once and judges whether a meaningful exchange is about to begin: you giving direction or asking something, or the voice telling you something you want. It judges as you would: how engaged you seem, whether you have just handed the agent a long task and now wait for it, and whether you asked something that gets an immediate answer. Sure enough that nothing is coming, and nobody having spoken while it read, voice goes on Standby at once: after "go to sleep", "stand by until I call you" or "I'm stepping away", after work handed off for a while, or when you have drifted off. Otherwise the window decides as before. What you said before Standby doesn't wake it; anything after does, as do the agent's news and approvals. Nothing on its way to the agent is cut off: a request not yet delivered, or a turn still being decided, keeps voice on.

How sure Jev must be is the setting `standbyFrom`, from 0 to 1 (0.5; 1 never goes on Standby on Jev's word). It and the quiet window (20 seconds) were chosen together on Nov 16, from a replay of every recorded quiet of Oct 31 to Nov 14 (1,635, about 100 an hour of voice) under each pairing, in order, voice on Standby staying there until your voice or the agent's news would wake it. A Standby counts as interrupting when a meaningful exchange (a steer from you, or news you listened to and accepted) begins within 20 seconds of it: judged blind on 400 of the quiets, from the three minutes that followed. With the 20-second window and 0.5: 29 Standbys an hour of voice, 5.9 of them interrupting, and 35% of what an always-connected voice would bill saved. The 15-second window with 0.5 interrupted 9.1 times an hour for 36.6% saved, a 10-second one 13.5 times for 38.9%. A score of 0.4 interrupts about six more times an hour at any window (12.9 at 20 seconds, for 38%); a higher one changes little (0.6: 5.2 and 33%; never on Jev's word: 4.7 and 31%). Jev's reading tells the quiets that last from those that don't only moderately (.66, and .64 on moments its question was not settled on; .5 is a coin flip): ten wordings of the question land between .51 and .67 and a stronger model forecasting blind does no better, because what follows a quiet is mostly not in the conversation yet. Every recorded spoken request for Standby passed 0.5 (7 of 7). With Jev's tuning on, you change either setting by asking for it; nothing else moves them.

When voice ends without anyone asking (the connection to GPT Live is lost, GPT Live closes it, or its audio stream stops while the page is still sending your microphone), the page reconnects by itself and resumes the conversation, at most twice in five minutes. Speech that had not been passed on to Claude goes with the next request instead of being sent when the connection drops. **End voice**, closing the tab, or moving voice to another page never reconnects. Below the voice buttons, the page shows whether it uses the local or the public link, and the last drop.

## Resume a conversation

Use Claude's own resume options, in the same project folder:

```sh
fdc claude --resume CLAUDE_SESSION_ID
```

`fdc claude --continue` and `fdc claude --resume` (Claude's picker) work too; the companion learns the session's ID from Claude's first hook. For a session launched by Full-Duplex Code, the terminal prints a **Local run** folder at startup. Open `connection.json` in that folder and copy its `sessionId` value. Use the complete ID; do not use the short suffix of the folder name. Keep the rest of that file private because it also contains connection credentials.

Accept the channel notice, open the new companion link, and click **Resume voice** to continue the earlier voice conversation, or **Start fresh**. The companion keeps each Claude session's last voice session and its spoken conversation in `.runs/voice-resume/`, readable only by you. The companion reads saved prompts, assistant text, tool calls, and tool results from that Claude session's transcript. Like any new voice connection, it starts with only the most recent of these; the rest stays in the transcript. Transcript records supply the history; newly arriving hooks supply live observations. Private thinking is not imported. The voice model has a finite context capacity.

## Add instructions to Live

Open **GPT Live prompt** in the companion, enter a short instruction under **Append a system instruction**, and click **Append instruction**. This adds guidance without replacing the base prompt or sending a request to Claude. While it is being applied, the exact text appears below with **Applying…**, or **Not confirmed** if it failed. Once Live acknowledges it, it appears at the end of the GPT Live prompt itself. An acknowledgment confirms that the API accepted it; it does not prove the model followed it.

Instructions added before voice starts appear in the prompt preview and are included when voice starts. They also carry into later voice connections in the same running companion. A new launcher starts fresh.

## Useful launch options

The companion's own options go between `fdc` and the agent's name: `fdc [options] <agent> [the agent's own arguments]`. An option the launcher does not know stops it before anything starts.

| Option | Purpose |
| --- | --- |
| `--voice marin` | Choose the GPT Live voice. |
| `--observe transcript` | Add saved-text/tool fallback observation if display hooks are unavailable. |
| `--port 8123` | Choose the local port. The default is 8123, so the companion address and Chrome's microphone permission stay the same between launches. If 8123 is busy, for example with a second companion, the launcher uses a free port and says so. `--port 0` always chooses a free port. |
| `--public` | Also reach the companion from a phone, through a temporary Cloudflare tunnel the launcher starts and stops. See [Use it from your phone](#use-it-from-your-phone). |
| `--no-store` | Don't ask OpenAI to store voice sessions. By default each voice session is created with `store: true`, so that **Resume voice** can continue it exactly. OpenAI keeps stored session recordings (audio and conversation) for 30 days and offers no public way to delete them earlier; projects with Zero Data Retention, or without storage enabled, can't store them. With `--no-store`, or when OpenAI refuses storage, **Resume voice** starts a new session with the conversation's text instead. |

For example:

```sh
fdc --voice marin claude
```

Run `fdc --help` to see all options. Transcript observation depends on when Claude saves messages, so updates can arrive later than in the default mode.

### Pass arguments to Claude Code

Everything after `claude` is Claude Code's own command line. The launcher passes it unchanged, in the order you gave it, after the options it adds for the companion (its MCP configuration, the voice channel, its hook settings and, for a new conversation, a session ID). Claude applies its normal override and merge rules; for example, you can choose its model or permission mode. Quoted prompts and option values are passed as arguments, without shell evaluation.

Start with Claude's permission checks disabled:

```sh
fdc claude --dangerously-skip-permissions
```

Or combine Claude flags with an existing conversation:

```sh
fdc claude --resume CLAUDE_SESSION_ID --dangerously-skip-permissions --model opus
```

You can also pass an initial prompt:

```sh
fdc claude --model opus "Explain this project"
```

`fdc claude --help`, `fdc claude --version` and Claude's subcommands, such as `fdc claude mcp list`, run Claude directly, without the companion.

The launcher refuses Claude options that would hide Claude from the companion, and says why: `--settings` (Claude keeps only the last one, so yours would replace the companion's hooks; put those settings in `.claude/settings.local.json` or `~/.claude/settings.json` instead), `--bare` and `--safe-mode` (they turn off hooks), `-p` / `--print` (Claude answers once and exits), `--bg`, `--cloud` and `--environment` (the session runs elsewhere), `--tmux`, and an `--mcp-config` that defines a server named `voice`. Your own MCP servers and channels load beside the companion's. See the [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference) for flag behavior.

## Use Codex

Put `fdc` in front of your usual Codex command, in your project's folder. Codex's own options and its `resume` and `fork` subcommands work as usual:

```sh
fdc codex
fdc codex --model gpt-5.5 --search
fdc --public codex resume SESSION_ID
```

You need Codex 0.155 or newer, signed in with `codex login`. The companion does not pass its OpenAI key to Codex, so a Codex that relies on `OPENAI_API_KEY` in the environment should sign in with `codex login --with-api-key` instead.

How it connects:

- The launcher starts its own Codex app server on this computer, protected by a random token, and runs your Codex command attached to it (`--remote`). Nothing is written to your project or to `~/.codex`: the companion's hooks are given to that app server as command-line settings.
- Codex runs a hook only once you have trusted it, and the companion's hooks are new to it. The launcher asks Codex for the name and hash of each of them and trusts exactly those, for this run only, as command-line settings too (`hooks.state`). Your own hooks keep the review status you gave them, and Codex asks about any you have not reviewed, as usual. If Codex would not run all of the companion's hooks, for example because hooks are turned off in your Codex configuration, the launcher stops and says so.
- The companion takes the terminal's thread as soon as Codex loads it, so you can click **Start voice** before you type anything, and a request can be the session's first message. That is a new session's thread as the terminal starts, a forked thread, or the one you resume. A resumed conversation is context for GPT Live from the start; a fork's earlier messages are not, because Codex keeps them with the original session. Codex 0.155 creates a new session's thread only with its first message, so there voice can start once you have sent one.
- A question asked aside, or a fork you ask for, goes to a fork of the thread (see above). fdc makes the fork on an app server of its own, with the permissions your options give (`-s`, `-a`, `--dangerously-bypass-approvals-and-sandbox`), names it after your thread (`thread/name/set`; the start of the thread's ID when you haven't named it with `/rename`), and opens it in the new window with `codex resume`. Without such options the fork has your Codex configuration's permissions, not ones you changed inside Codex with `/permissions`. The fork's window closes on the way back to the main session.
- With `resume` and `fork`, Codex refuses permission options such as `-a` and `-s` when it runs attached to an app server ("Permission overrides are not supported when resuming a remote task"). The resumed session may not keep the permissions it had: in a check, a session started with `-s workspace-write` resumed as `read-only`. Change them inside Codex with `/permissions`.
- fdc's instructions (how voice requests reach Codex, and how to make a page the voice can present) come with the answer to Codex's SessionStart hook, which Codex adds to its context: in a new session, a resumed one, one started without fdc, and again after compaction. Nothing is written to your configuration.
- A spoken request steers Codex's running turn (`turn/steer`); when Codex is idle, or the turn ends first, it starts a new turn. Codex sees the request labeled `[Voice request …]`. Approval prompts still appear in the Codex terminal.
- The companion observes Codex's hooks (prompts, tools, approvals, turn ends) and follows its transcript for assistant messages and steered requests. The final message of a turn is observed once. What reaches GPT Live follows the same rules as for Claude, with Codex's own table: patches, command output and web results keep their first and last 600 characters.

Refused, with the reason: `codex exec` and `codex review` (no interactive terminal), `--remote` (the companion attaches Codex to its own app server), and turning hooks off. `fdc codex --help` and subcommands such as `fdc codex login` run Codex directly.

To resume a Codex session, use Codex's own `resume` in the same project folder: `fdc codex resume SESSION_ID`, `fdc codex resume --last`, or `fdc codex resume` for Codex's picker. The session ID is in `connection.json` in the run folder, as for Claude, and in Codex's own session list.

When context lands while you finish speaking, GPT Live sometimes answers without passing the request on (without Jev): in a check, it delegated 3 of 5 requests while context arrived every 1.5 seconds, and 4 of 4 without. Agent updates therefore wait while you talk and for two seconds after (see the context section). If a request does not show up in the timeline, say it again.

When a voice session ends for any reason (you end it, the microphone stream stops, the connection drops), whatever you said since the last request passed on goes to the agent anyway. It is marked as sent because the session ended, with the reason, so the agent knows it may be unfinished or not a request at all. Nothing is sent if everything you said had already been passed on.

## Use Pi

Put `fdc` in front of your usual Pi command, in your project's folder. Pi's own options work as usual:

```sh
fdc pi
fdc pi --model sonnet:high
fdc pi --continue
```

You need Pi 1.0, signed in once with `/login` inside Pi; `fdc doctor pi` checks both. Pi can be installed or run from a checkout through a shell alias, such as `alias pi=~/pi/pi-test.sh`.

How it connects:

- Pi has no hooks, channel or app server. Its extensions are its way in, so the launcher loads the companion's extension ([`extension.ts`](src/adapters/pi/extension.ts)) for this run only, with `-e`, ahead of your own arguments. Nothing is installed in Pi, and `--no-extensions` still loads it. Your own extensions and MCP servers load beside it.
- The extension forwards Pi's events to the bridge, as a command hook does: your input, each finished message, each tool's start and end, questions waiting in the terminal, compaction, and the end of the run (`agent_settled`, after which Pi will not continue by itself). It leaves out each token of a message and partial tool output, whose end events carry them whole, and events that repeat the whole context. Its handlers return nothing, so it never changes what Pi does.
- The extension adds fdc's instructions (how voice requests reach Pi, and how to make a page the voice can present) to Pi's system prompt as one section, `<full-duplex-code>`, before every run: beside your own `--system-prompt` or `--append-system-prompt`, in new, continued and resumed sessions alike.
- A spoken request reaches Pi through the same extension, labeled `[Voice request …]`, as a steer: while Pi works, it lands after the current tool calls and before the next model call; while Pi is idle, it starts a turn. Pi reports it as input from the extension, which the timeline shows as received.
- The extension reports Pi's session as Pi starts, so you can click **Start voice** before typing anything. With `--continue`, `--resume`, `--session` or `--fork`, the session's saved messages are context for GPT Live from the start, read from Pi's session file. `/new`, `/resume` and `/fork` inside Pi move the companion to the new session.
- What reaches GPT Live follows the same rules as for Claude, with Pi's own table: the assistant's text stays whole, the provider's bookkeeping and the signatures of its reasoning are removed, finished messages that repeat an input or a tool result are not sent, and file content, command output and script output keep their first and last 600 characters.

Refused, with the reason: `-p` / `--print` and `--mode json` or `rpc` (no interactive session). `fdc pi --help`, `--version` and subcommands such as `fdc pi mcp list` run Pi directly. Pi Durable's coding agent loads no extensions, so the companion cannot reach it.

The launcher finds every agent's command as your shell does: on your PATH, or else as an alias in your interactive shell, which it reads once and runs directly. A shell function is not followed.

## Use Antigravity

Put `fdc` in front of your usual Antigravity command, `agy`, in your project's folder. agy's own options work as usual:

```sh
fdc agy
fdc agy --model gemini-3.8-flash-high --effort high
fdc agy --conversation CONVERSATION_ID
fdc agy --continue --mode accept-edits
```

You need the Antigravity CLI (agy 1.5 or newer), signed in; `fdc doctor agy` checks both. Its default model, Gemini 3.8 Flash with high thinking, is the one fdc was tried with; what you choose with `--model` or `/model` applies.

How it connects:

- agy loads a plugin of fdc's while fdc runs. The launcher writes it to a folder for your project in the system's temporary folder and adds that folder to agy's workspace (`--add-dir`); nothing is written to your project or to `~/.gemini`. agy remembers the workspace a conversation was made in, and resuming or forking it runs that folder's plugin, so the folder is the same for every session in the project: each one rewrites it (its hooks reach that session's bridge), and it is emptied when fdc stops, so agy run without fdc does none of it. A second fdc running in the same project at the same time gets a folder of its own, and a conversation it makes resumes later without fdc's hooks. agy lists workspace folders in order of their paths and works in the first one, and the temporary folder comes after your project; it is read-only, and fdc's instructions say it is not your project.
- The plugin's hooks run fdc's relay before and after each model call, after each tool and at each turn's end. None runs as a tool starts: agy reads such a hook's empty answer as a refusal, and blocks the tool. fdc's instructions are the plugin's rules, which agy puts in the system prompt of every conversation it opens, new or resumed, and after compaction.
- A spoken request reaches agy as your own message, labeled `[Voice request …]`. While agy works, the hook before its next model call adds it, after the tool under way. While it rests, fdc wakes the conversation through agy's language server on this computer (as a background task's end wakes it), and the hook of the turn that starts adds it the same way. fdc chooses the token that server requires as agy starts, and reads the port it listens on from agy's log, which it keeps in the run folder (`--log-file`, unless you give your own).
- agy opens a new conversation only with a first message, and only an open one can be reached. So a new session starts with fdc's greeting, a one-word exchange ("Voice is on…", "Ready."), unless you start it with your own (`-i`). The greeting's model call also warms agy's cache for your first request. `--conversation` and `--continue` open yours, and its messages are context for GPT Live from the start. Switching conversation inside agy (`/resume`, `/fork`, or `/new` once its first message is sent) moves the companion to it.
- The companion follows agy's transcript for your messages, its replies and what each tool answered, and its log for a tool waiting for your approval: GPT Live is told when agy needs you in its terminal. Approve or decline there. agy has no hook as a tool starts, so a tool's start is known from the reply that calls it. A command that runs more than a few seconds, agy sends to the background and ends its turn, going on by itself when it ends: the companion counts it as still working, waiting for that task.
- A question asked aside, or a fork you ask for, goes to agy's own fork of the conversation, made through the main session's language server at the end of its last finished reply, and opened in the new window with `--conversation` and a first message of fdc's saying what the fork is for; the question comes with it. The fork runs the main session's plugin, whose hooks fdc hands to the fork. agy gives a fork the title of the conversation it forks; fdc renames it as it makes it (`UpdateConversationAnnotations`, what agy keeps in `~/.gemini/antigravity-cli/annotations/`). The fork's window closes on the way back to the main session.
- A wake goes only once agy has finished starting: woken earlier, it ran a turn without its hooks. If a wake still brings no model call that takes the request, fdc tries once more and then says so; agy, woken without a request, answers "Waiting".
- What reaches GPT Live follows the same rules as for Claude, with agy's own table: its replies stay whole, its reasoning is left out, and what a tool was asked and answered keeps its first and last 600 to 750 characters. An MCP tool is named as Claude names it (`mcp__server__tool`), so a page agy shows with Open Claude in Chrome's browser tools becomes the page the voice presents. fdc's plugin brings those tools, its plain MCP server found where Chrome finds its native host, unless agy's own MCP configuration has them already. agy asks before each MCP call, so approve the browser tools in its terminal, or allow them once for good ("always allow"), as `approval_mode` does for Codex.

Refused, with the reason: `-p` / `--print` and the other print options (no session to talk to), and `--remote-agent` (the conversation runs on another machine). `fdc agy --help`, `--version` and subcommands such as `fdc agy mcp list` run agy directly. The voice tool's learned instructions are written with a one-off `agy -p --sandbox`, in a temporary folder.

## Use Hermes

Put `fdc` in front of your usual Hermes Agent command, `hermes`, in your project's folder. Hermes's own options work as usual:

```sh
fdc hermes
fdc hermes --tui
fdc hermes -m anthropic/claude-sonnet-4.6 --yolo
fdc hermes --resume local-SESSION_ID
```

You need Hermes Agent with a model set up (`hermes model`); `fdc doctor hermes` checks both. Hermes gets none of the companion's keys: if your model's key is only in your shell's environment, put it in Hermes's own `.env` (`hermes config env-path`).

How it connects:

- Hermes keeps its sessions in its gateway, a daemon on this computer that its terminal starts and attaches to. The companion attaches to the same gateway as a second viewer of your terminal's session (`hermes gateway attach`, the way Hermes documents for clients with their own interface). It never starts or stops the gateway, and it answers none of Hermes's questions: approvals and clarifying questions stay in the terminal, and GPT Live is told when Hermes waits for you there.
- A new session is found on the gateway as the terminal opens it: the terminal session started in this folder since `fdc` started Hermes, with fdc's skill preloaded. Two `fdc hermes` started in the same folder within the same few seconds could take each other's session; start them a moment apart.
- fdc's instructions (how voice requests reach Hermes, and how to make a page the voice can present) are a skill, `fdc-voice`, which fdc writes to your Hermes profile's skills folder and each new session preloads (`--skills fdc-voice`, added to your command). Hermes renders a session's skills into its prompt once, as the session is created, and keeps them for its life, compaction included. The skill stays in your skills folder, so `/new` keeps working in those sessions; it is listed among your skills in other Hermes sessions too, and does nothing there. `--safe-mode` and `--ignore-user-config` sessions take no skills, so they run without fdc's instructions.
- A spoken request reaches Hermes as your own message, labeled `[Voice request …]`: while Hermes works, as a steer (`session.steer`), which Hermes adds to the running turn after its current tool calls; otherwise as a prompt that starts a turn (`prompt.submit`).
- The companion follows the gateway's events for the session: your input, each tool's start and end, messages Hermes surfaces before its final answer, the final answer, questions waiting in the terminal, and subagents starting and finishing. It leaves out the streamed pieces of text and reasoning, usage, and listings that changed elsewhere.
- Hermes's classic terminal shows only what is typed in it: a spoken request and its reply happen in the session without appearing there (they are on the companion's page, and Hermes knows of them). `hermes --tui` shows them as they come.
- A question asked aside, or a fork you ask for, goes to Hermes's own branch of the session (what `/branch` does), opened in the new window with `--resume`. Hermes branches a session only between turns, so while it works no fork opens and the words go to the session itself. The branch keeps what the session was started with, fdc's instructions included.
- What reaches GPT Live follows the same rules as for Claude, with Hermes's own table: its replies stay whole, its reasoning and usage are left out, and a file being written, an edit and a tool's output keep their first and last 600 to 750 characters.

Resume by session ID only: `fdc hermes --resume local-…` (Hermes prints the ID as it exits, and `hermes sessions list` shows them). `-c` and a resume by title or `latest` are refused: Hermes picks the session itself and names it to no one outside, so the companion can't tell which one the terminal opened. A session fdc started earlier still has fdc's instructions when resumed; one you started without fdc does not, and Hermes refuses a resume that adds a skill: voice requests still reach it, without the guidance on presentable pages. `/new`, `/branch` and `/resume` typed in the terminal move it to another session, and the companion stays with the one it followed: restart `fdc` to follow the new one.

Refused, with the reason: `-z`, `-Q` and `--format` (no interactive session), and the resumes above. `fdc hermes --help`, `--version` and subcommands such as `fdc hermes sessions list` run Hermes directly. The voice tool's learned instructions keep your own words when it runs with Hermes: Hermes has no one-off mode without tools and without a saved session for rewriting them.

## Several sessions at once

With more than one `fdc` running from this installation, one tab holds them all. A strip at the top of the page lists them: folder, agent and session, whether voice is on, ready (the microphone allowed and the page clicked), the agent not connected, or unreachable, and which are public. The tab loads every running session's page; click one to show it in place of the current one. A session you don't see keeps running: if its voice is on, it keeps listening and talking, so several sessions can talk in one tab at once (on speakers, each also hears the others; headphones avoid that). Allowing the microphone once for the tab covers every session in it. The tab belongs to the session you opened it from: if that `fdc` stops, open another's link. A page opened through `--public` lists only companions that are public too, and never another's local link.

## Use it from your phone

You can talk to Claude from your phone while it keeps running on your computer. Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) once (for example `brew install cloudflared`), then add `--public`:

```sh
fdc --public claude
```

The launcher starts a temporary Cloudflare tunnel, waits until the link actually opens the page, and prints a **From your phone** link with a QR code. (Cloudflare names a new tunnel a few seconds before the name resolves; a device that tried it in that window could be told it does not exist for up to a minute, so the launcher checks with Cloudflare's own nameservers first.) Scan it with your phone's camera, open it in Chrome or another Chromium browser, and click **Start voice**. Then press Enter in the terminal to start Claude. When Claude ends for any reason, including Ctrl-C at the prompt or closing the terminal, the launcher closes the voice session and stops the tunnel. Without `--public`, nothing is reachable from outside this computer.

You can open the page on your computer and on your phone at the same time, in any order, before or after Claude starts. Every open page follows the session, and voice runs in one of them. On another page, **Start voice** becomes **Move voice here**, which ends voice where it was and starts it on that page. A page whose connection drops, for example when the phone sleeps, reconnects by itself; voice on that page ends, and you can start it again. Each start of `fdc` makes new links, so a page opened from an earlier start's link says so.

The tunnel gives the page the `https://` address a phone needs for its microphone. Voice audio does not use it: it goes directly between the phone and OpenAI, as it does from a desktop browser. The page's local audio audit copy does travel through it (about 1.3 Mbit/s); when the phone's uplink falls behind, the page drops audit audio until it catches up, and the audit records the gap. It never ends voice. Only the page and its voice connection are accepted through the tunnel; Claude's hooks and channel connection are refused unless they come from this computer directly.

**Keep the link private.** The tunnel's address is new and random each run, but it is public, and the secret in the link is the only lock. Anyone with the link can direct Claude on your computer; with `--dangerously-skip-permissions`, that includes running any command.

Keep the companion page in the foreground on your phone: locking the screen or switching apps can pause the microphone, and voice ends after 5 seconds without microphone audio. Click **Resume voice** to continue. Your computer must stay awake while the launcher runs.

## Costs

OpenAI bills the connected voice session, including time spent listening or muted. Claude usage remains on your existing Claude account. Use **End voice** when you are done.

```sh
fdc usage
```

The application estimates voice cost at $0.05 per minute and tracks cumulative usage without a local spending cap. GPT Live bills by the second, but at least 15 seconds for each session the page connects (WebRTC): twelve 5-second sessions billed 3 minutes, $0.15 (Oct 21). Standby's quiet window (60 seconds) already keeps every session that long, so a wake costs nothing extra. Voice stays connected until you end it, close the companion, or the connection ends, except on [Standby](#standby), which disconnects it while the conversation is quiet; there is no local duration limit. Check [OpenAI's model page](https://developers.openai.com/api/docs/models/gpt-live-1) for current service pricing and availability.

While connected, the application saves usage reported by the API. Final usage confirms the cost when the session ends. If the connection is lost before final usage arrives, the last reported amount is retained and may be incomplete. Older unfinished sessions may retain their original cost estimates.

Usage history stays in `.runs/budget.json`. Existing history is preserved; old spending limits no longer block new sessions. Use **End voice** to stop the voice connection and its billing; Claude stays open.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| The launcher won't start | Run it in an interactive terminal and run `fdc doctor`. Check Node, Claude sign-in, and `.env`. |
| The agent exits right after it starts | The launcher repeats the agent's own error output (stderr), unchanged, after a red `fdc:` line once the agent has exited, and saves it in the run folder's `events.jsonl` (`agent.exit`). An agent that shows its error on screen instead, as Claude does, leaves it just above that line. |
| A resumed conversation isn't found | Start `fdc` from a normal terminal, not from inside another Claude Code session: there, Claude starts as that session's child and does not save its conversation. |
| Start voice stays disabled | Accept any pending channel notice or trust prompt in the Claude terminal. Check whether your organization permits channels. |
| The companion can't hear you | Allow microphone access in Chrome and macOS. Check the **Microphone** selection beside the voice buttons and whether it is muted. |
| OpenAI rejects the connection | Check the key, API account billing, and access to `gpt-live-1`. A successful doctor check alone does not verify these. |
| Claude hooks | Every raw observation, including tool calls/results, file changes, displayed text, and lifecycle hooks, at bridge receipt time. The filtered Live view goes to thinking; originals remain here. |
| Context to Live | Every actual thinking append and commentary append, from send to acknowledgment. Click for the exact JSON. Acknowledgment does not mean the model has finished using the content. |
| The companion misses terminal text | Confirm Claude was started through this launcher. If hooks are unavailable, restart the same session with `--resume SESSION_ID --observe transcript`. |
| The page says its link is from an earlier start | Each start of `fdc` makes a new link. Open the link it printed this time. |
| Voice is on in another tab or device | Voice runs in one page at a time. Click **Move voice here** to bring it to this page. |
| Voice disconnected | The page reconnects by itself and resumes voice, up to twice in five minutes; after that, click **Resume voice**. Resolve any terminal or channel issue first. |
| An old launcher still reports a budget limit | Exit Claude with `/exit`, restart the launcher, and use the newly opened companion tab. |

Voice closes automatically if microphone streaming stops (or GPT Live stops receiving it; the 5 seconds start counting once GPT Live's audio has started) or the Claude channel remains disconnected. This avoids leaving a paid connection running without a usable companion.

## Local records and sharing

`.runs/` contains connection details, event logs, conversation text, and the usage ledger. `.env`, `.runs/`, `.cache/`, `.scratch/`, and `docs/` are ignored by Git. Each voice connection saves private 24 kHz mono WAV files under `.runs/<run>/audio/<voice-id>/`: `microphone.wav` (microphone before the noise gate, respecting mute), `input.wav` (microphone audio received by Live and reflected over its control connection; WebRTC encoding may alter the samples), `output.wav` (Live audio received, in order), and `playback.wav` (browser-rendered audio, including silent playback gaps). `microphone.wav` goes on through the Standby that follows its connection, on the same clock: the page keeps recording wherever there is sound (anything above the room's silence, far below the noise gate), with the 5 seconds before it and after, and everything from the wake until the next connection's recording begins. So what you say on Standby is on record as the microphone had it, where you said it, whether or not it woke voice (before Nov 16 the words that woke voice were only in the next connection's `input.wav`, as replayed a few seconds late, and words that woke nothing were nowhere). Silence there is not recorded: it is a gap the log names (`standby_quiet`), zeros that take no disk space on APFS, though the file's length spans the whole Standby. A muted microphone is not recorded. These are local recordings; OpenAI's stored sessions (see `--no-store`) are separate. They use about 11.5 MB per minute combined. `events.jsonl` includes sample offsets, audio levels, playback backlog, hook events, exact context appends and acknowledgments; `jev.jsonl`, with Jev, every Jev call with what fdc did with it. `timeline.json` preserves the Gantt when voice ends, the browser disconnects, or the launcher exits. Browser crashes may lose their last in-flight playback packets; audit gaps and failures are logged. Old runs without these files cannot recover audio retrospectively. Delete a run’s directory to delete its recordings.

Treat logs and companion links as private. When reporting a problem, share the error and reproduction steps after removing keys, connection tokens, and private project content.

## How the code is organized

The TypeScript sources run directly under Node; the bridge strips the page modules' types when it serves them. `npm run typecheck` checks everything with `tsc`.

- `src/core/` is the part shared by every coding agent: the bridge and its endpoints, the open pages, voice sessions, the mediator, the observation feed, the context queue, the delivery outbox, status and the event log, the timeline, the audio audit, the usage ledger and the command-hook relay.
- `src/adapters/claude/` is everything specific to Claude Code: its hooks and launch flags (`launch.ts`), how its hooks become observations and turn state (`observer.ts`), what of them reaches GPT Live (`context.ts`), the voice channel it is reached through (`delivery.ts`, `channel-server.ts`) and its wording (`profile.ts`).
- `src/adapters/codex/` is the same for Codex: its app server and hooks (`app-server.ts`), its command (`launch.ts`), hooks and transcript as observations (`observer.ts`), and delivery by `turn/steer` or a new turn (`delivery.ts`).
- `src/adapters/pi/` is the same for Pi: the extension Pi loads (`extension.ts`), its command (`launch.ts`), its events and session file as observations (`observer.ts`), and delivery through the extension (`delivery.ts`).
- `src/adapters/hermes/` is the same for Hermes: its gateway, which the companion attaches to as a viewer (`gateway.ts`), the gateway's events as observations (`observer.ts`), delivery by `session.steer` or `prompt.submit` (`delivery.ts`), and the skill that carries fdc's instructions (`skill.ts`).
- Every adapter reads its agent's own arguments (`arguments.ts`).
- `src/launcher/` holds the launcher's option parsing, Enter prompt and tunnel; `src/cli.ts` runs them.
- Each of your turns is read as the voice begins to answer and once the conversation goes quiet (`src/core/mediator.ts` finds both; `turn.ts` acts on Jev's readings, `jev.ts`, over what GPT Live perceived, `perceived.ts`): with their features on (`features.ts`) sessions (`sessions.ts`), the learner and the tuner; what needs the agent goes to it; `delegation-audit.ts` records what came of each turn, and `jev-audit.ts` every Jev call, with what fdc asked, Jev's answers and what fdc did with them. The page follows the voice's words, one command at a time (`presenter.ts`, `speech-cues.ts`; `stage.ts` with `stage-page.js`, the page in the browser, reached through Open Claude in Chrome); the goal and where you moved the page yourself are kept in `voice-sessions.ts`. Who does what is one account for the voice and for Jev (`roles.ts`).
- `web/` is the page: audio I/O, page UI, bridge client, WebRTC peer, timeline view, sound cues and the audio worklet.

The core reaches an agent only through the adapter contract in `src/core/adapter.ts`: a `profile` (names, the event that ends a turn, whether assistant text streams during the turn and whether a request can reach a running turn), `launch()`, `observations` in one shared format (kind, text, raw event, time, turn state), `deliver()`, which reports how far a request got, and `history()`. Prompts, context labels, the page and the timeline take the agent's names from its profile.

To support another coding agent, start from [CONTRIBUTING.md](CONTRIBUTING.md).

## Checking an installation

`npm test` runs offline checks without OpenAI spending. `npm run test:stage-page` checks the stage script in headless Chrome: where the viewer is in words and in structure, a table's rows and columns ringed, the viewer's own scrolling told apart from fdc's moves, a part's own controls offered once it is on screen, and steps on the way that don't wait for their scroll; no API credits. `npm run test:presenting` presents pages with real GPT Live and Jev (about $0.40 a run): a new report walked through, pointed at and switched; a step-through box; voice ended and resumed, Standby and a wake; the controller edited and the page reloaded mid-session; fdc restarted; an existing documentation page given a controller; and a walkthrough that goes on while you listen. fdc's page runs in headless Chrome with a virtual microphone, and the presented pages in another headless context through a test transport; the report goes to `.scratch/presenting-e2e/`. `npm run test:pages` opens companion pages in real Chrome in the orders people use: before the agent is ready, on two devices at once, moving voice between them, after a dropped connection, from an earlier start's link and after the companion stops; `npm run test:pages -- --public` does the same with the second device on a real Cloudflare tunnel. Neither spends API credits. `npm run test:standby` checks Standby in real Chrome with a stand-in GPT Live: quiet goes on Standby, speaking wakes it by resuming the paused session (a slow one too), the far end hears the speech from before and while it reconnected, and a resume that never starts gives way to a new session on the same microphone; no API credits. `npm run test:standby-voice` does it with real Claude and real GPT Live (about a minute of billed voice): Claude finishing a slow task wakes voice and GPT Live reports it without a greeting, then speaking wakes it and GPT Live answers from the conversation. `npm run test:standby-jev` checks Standby on Jev's word with real GPT Live and real Jev (about half a minute of billed voice): in the middle of a back-and-forth the quiet after each answer is read and voice stays on, and after "go on standby until I call you" voice is on Standby seconds after the answer, with the quiet window set to a minute. `npm run test:ui` checks the live timeline, hover details, navigation, reload, and real browser audio capture/playback between two local WebRTC peers, with a virtual microphone and no paid API connection. `npm run test:hooks` uses synthesized speech to check recall of file/tool details and new work through the one-way channel; it starts a paid voice session. `npm run test:updates` checks a rapid seven-step Claude task, complete thinking delivery without progress speech cues, and status recall with real voice.

`npm run test:codex` runs one real Codex session with real voice: a spoken request steers Codex's running turn, and Codex acts on it in that turn. `npm run test:codex-start` starts real Codex without a first message, then resumes and forks that session; each time a request delivered before anything is typed becomes the session's first message. It uses a little Codex usage and no voice. `npm run test:pi` does the same for real Pi: a request as the first turn, a second one steered into a running command, then the session continued. It uses a little of the model usage Pi is signed in to, and no voice; set `PI_BIN` to a checkout's `pi-test.sh` when no `pi` is on the PATH. `npm run test:pi-voice` adds real voice: a spoken request steered into work typed in Pi's terminal, then a spoken question GPT Live answers from Pi's events. The other integration commands in `package.json` start real Claude and OpenAI voice sessions. They require macOS `say`, `ffmpeg`, and the relevant browser setup; they consume API credits. Ordinary use does not require these test tools.

## License

Full-Duplex Code is available under [PolyForm Noncommercial 1.0.0](LICENSE). Preserve the license and required attribution when sharing permitted copies. Commercial use is not granted by this license.
