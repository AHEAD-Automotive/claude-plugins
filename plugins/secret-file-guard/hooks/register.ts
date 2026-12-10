import type { Register } from 'claude-code'

// The gap this closes: a `Read(./.env)` deny rule covers the file-reading tools --
// Read, Grep, Glob, @-mentions -- but not a shell command that opens the same file.
// `cat .env` walks straight past it. This refuses the shell call instead.
//
// Each pattern is anchored at a path boundary rather than at the start of the word,
// so every spelling of the same file is caught alike: `.env`, `./.env`, `../.env`,
// `/workspaces/propoints/.env`.
const SECRET_PATHS: RegExp[] = [
  /(^|\/)\.env$/,
  // .env.production, .env.local -- but not the templates that are meant to be committed
  /(^|\/)\.env\.(?!example$|sample$|template$|dist$)[\w.-]+$/,
  /(^|\/)master\.key$/,
  // Rails credentials, both the single file and the per-environment ones, whose
  // names are the environment rather than anything fixed
  /\.yml\.enc$/,
  /(^|\/)config\/credentials\/[\w-]+\.key$/,
  /(^|\/)local_secret\.txt$/,
  // The Ansible vault password. One file opens every secrets.yml in the infra repo, so it
  // gets a fixed name everyone keeps it under.
  /(^|\/)\.ahead-vault-pass$/,
]

// The vault can be opened without naming that file: ANSIBLE_VAULT_PASSWORD_FILE points
// ansible at it, so `ansible-vault view` decrypts on Claude's behalf, and `cat` of the
// variable reads it. A playbook run is left alone: it decrypts inside ansible and prints
// nothing, and it is how the infra repo is used at all.
const VAULT_WORDS: RegExp[] = [
  /(^|\/)ansible-vault$/,
  /^\$?ANSIBLE_VAULT_PASSWORD_FILE$/,
  /^--vault-(password|pass)-file$/,
  /^--vault-id$/,
]

// Shell punctuation that ends one word and starts the next, so a file named inside
// `$(cat .env)` or `cat .env|head` is found as readily as one standing on its own.
const WORD_BREAK = /[\s'"`;|&()<>{}=,]+/

const wordsOf = (command: string): string[] =>
  command.split(WORD_BREAK).map(word => word.replace(/\\/g, '/'))

const matching = (command: string, patterns: RegExp[]): string[] => [
  ...new Set(wordsOf(command).filter(word => patterns.some(pattern => pattern.test(word)))),
]

const AFTERWARDS =
  'A transcript is kept, so a key read into one has to be rotated afterwards. Ask the ' +
  'person for the single value needed, or read it from the running process rather than ' +
  'from the file.'

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, ($, e, next) => {
    const files = matching(e.command, SECRET_PATHS)
    const vault = matching(e.command, VAULT_WORDS)

    if (files.length === 0 && vault.length === 0) return next(e)

    if (files.length === 0) {
      return {
        deny:
          `${$.plugin.name}: this command uses ${vault.join(', ')}, which opens the Ansible ` +
          `vault and would put its secrets in the transcript. ${AFTERWARDS} To compare or ` +
          'check a vault file, let the person run the command and report what they need.',
      }
    }

    return {
      deny:
        `${$.plugin.name}: this command names ${files.join(', ')}, which holds credentials. ` +
        `${AFTERWARDS} If the file genuinely has to be changed, say what the change is and ` +
        'let the person make it.',
    }
    // A guard that fails open is decoration: if the check itself throws before the
    // command has gone through, the command is refused rather than waved past.
  }).catch(($, e, next) =>
    next.called
      ? next(e)
      : { deny: `${$.plugin.name}: its guard failed, so the command was not run.` },
  )
}
