import { expect, test } from 'claude-code/testing'

// Nothing sits beneath the mod in a test, so this hook stands for the engine:
// every command the guard lets through resolves here as if it had run.
const theCommandRan = () => ({ result: { stdout: '', stderr: '' } })

const REFUSED = [
  'cat .env',
  // the one that actually happened: a window of lines, not the whole file
  "sed -n '25,45p' .env",
  'grep DATABASE_URL .env',
  'cat ./.env',
  'cat ../.env',
  'cat /Users/someone/projects/ahead/propoints/.env',
  // the bind-mounted copy inside the devcontainer is the same file
  'docker exec propoints_devcontainer-app-1 bash -lc "cat /workspaces/propoints/.env"',
  // naming it in an assignment is still naming it
  'f=.env; cat $f',
  'echo $(cat .env)',
  'cat .env.production',
  'cat .devcontainer/.env',
  'cat config/master.key',
  'cat config/credentials.yml.enc',
  'cat config/credentials/production.yml.enc',
  'cat config/credentials/production.key',
  'cat tmp/local_secret.txt',
  // The Ansible vault password, which opens every secrets.yml in the infra repo
  'cat ~/.ahead-vault-pass',
  'cat /Users/someone/.ahead-vault-pass',
  // The same file reached without its name, through the variable that points at it
  'cat "$ANSIBLE_VAULT_PASSWORD_FILE"',
  'cat ${ANSIBLE_VAULT_PASSWORD_FILE}',
  'echo $ANSIBLE_VAULT_PASSWORD_FILE',
  // Or by having ansible decrypt on Claude's behalf: what actually happened
  'git show origin/main:propoints/playbooks/group_vars/staging/secrets.yml | ansible-vault view -',
  'ansible-vault view propoints/playbooks/group_vars/staging/secrets.yml',
  '/opt/homebrew/bin/ansible-vault decrypt --output - secrets.yml',
  'ansible-playbook site.yml --vault-password-file ~/vault.txt',
  'ansible-playbook site.yml --vault-password-file=~/vault.txt',
  'ansible-playbook site.yml --vault-pass-file ~/vault.txt',
  'ansible-playbook site.yml --vault-id staging@~/vault.txt',
  // A script handed over in the same command is still text the guard reads
  "python3 - <<'EOF'\nimport subprocess\nsubprocess.run(['ansible-vault', 'view', 'secrets.yml'])\nEOF",
]

const ALLOWED = [
  'ls -la',
  'git status',
  'bundle exec rspec spec/models',
  // the committed template carries no secrets and is read all the time
  'cat .env.example',
  'cat .env.sample',
  'cat config/database.yml',
  "grep -rn 'DATABASE_URL' config/",
  // a bare `env`, and a word that merely starts the same way
  'env | sort',
  'cat environment.md',
  // The vault itself is ciphertext and is diffed and committed all the time
  'git diff --stat propoints/playbooks/group_vars/staging/secrets.yml',
  'head -1 propoints/playbooks/group_vars/staging/secrets.yml',
  // A playbook run decrypts in ansible's own process and prints no secrets
  'ansible-playbook -i inventory.yml setup_nodes.yml --limit staging',
  // Words that only resemble the guarded ones
  'cat vault-pass-notes.md',
  'grep -rn ANSIBLE_CONFIG ansible.cfg',
]

const VAULT_COMMANDS = [
  ['cat ~/.ahead-vault-pass', '.ahead-vault-pass'],
  ['cat "$ANSIBLE_VAULT_PASSWORD_FILE"', 'ANSIBLE_VAULT_PASSWORD_FILE'],
  ['ansible-vault view secrets.yml', 'ansible-vault'],
] as const

test('it refuses a shell command that would read a credential file', async ($, on) => {
  on('tool.call', theCommandRan)

  for (const command of REFUSED) {
    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toBeDefined()
    expect(answer.result).toBeUndefined()
  }
})

test('it leaves every other command alone', async ($, on) => {
  on('tool.call', theCommandRan)

  for (const command of ALLOWED) {
    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toBeUndefined()
    expect(answer.result).toBeDefined()
  }
})

test('the refusal says which file it is about', async ($, on) => {
  on('tool.call', theCommandRan)

  const answer = await $.tool.call({ tool: 'Bash', command: 'cat config/master.key' })

  expect(answer.deny).toContain('master.key')
  expect(answer.deny).toContain('secret-file-guard')
})

test('a refusal over the vault names what gave it away', async ($, on) => {
  on('tool.call', theCommandRan)

  for (const [command, named] of VAULT_COMMANDS) {
    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain(named)
    expect(answer.deny).toContain('vault')
  }
})
