import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCommand } from '../../core/command.ts';

// fdc's instructions reach a Hermes session's system prompt as a skill preloaded at launch (`--skills`), Hermes's own
// way to give one session standing guidance: Hermes renders it into the session's prompt as the session is created,
// keeps it there for every turn and through compaction, and refuses a resume that changes it. A skill is a folder in the
// profile's skills directory, so fdc writes one there, and keeps it to its current instructions.

/** The skill's name, and its folder's. */
export const SKILL_NAME = 'fdc-voice';

/** The home of the profile the command names (where its skills are), as Hermes says; its default when Hermes can't say. */
export function hermesHome(profile: readonly string[]): string {
  // The home the terminal's Hermes inherits, unless the command names another profile.
  if (process.env.HERMES_HOME && !profile.length) return process.env.HERMES_HOME;
  const asked = runCommand('hermes', [...profile, 'config', 'path']);
  const file = asked.status === 0 ? String(asked.stdout).trim().split('\n').at(-1) : undefined;
  if (file && path.isAbsolute(file)) return path.dirname(file);
  return process.env.HERMES_HOME || path.join(os.homedir(), '.hermes');
}

export const skillText = (instructions: string) => `---
name: ${SKILL_NAME}
description: "Full-Duplex Code (fdc): how the user's voice requests reach you and how to make pages the voice can present. fdc preloads it in the sessions it starts."
version: 1.0.0
author: Full-Duplex Code
---

${instructions}
`;

/** Writes the skill with these instructions into the home's skills directory, unless it already says them; returns its file. */
export function writeSkill(home: string, instructions: string): string {
  const file = path.join(home, 'skills', SKILL_NAME, 'SKILL.md'), text = skillText(instructions);
  let current: string | undefined; try { current = fs.readFileSync(file, 'utf8'); } catch {}
  if (current !== text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
  return file;
}
