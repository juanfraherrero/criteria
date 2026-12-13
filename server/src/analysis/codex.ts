// Codex tool calls as the rest of the pipeline reads them. Codex names and
// shapes its tools differently from Claude: shell calls carry JSON arguments
// (`{"command":["bash","-lc","make check"]}` or `{"cmd":"make check"}`) and
// `apply_patch` is a custom tool whose input is the patch text. Pure.

export const CODEX_SHELL_TOOLS = new Set([
  'shell',
  'exec_command',
  'shell_command',
  'local_shell',
]);
export const CODEX_EDIT_TOOL = 'apply_patch';

const SHELLS = new Set(['bash', 'sh', 'zsh', 'fish']);

// `bash -lc 'make check'` → `make check`; other argv is joined as it is.
function unwrapShell(words: string[]): string {
  const bin = (words[0] ?? '').split('/').pop() ?? '';
  const flag = words[1] ?? '';
  if (SHELLS.has(bin) && /^-\w*c$/.test(flag) && words.length >= 3)
    return words.slice(2).join(' ');
  return words.join(' ');
}

// The shell line of a Codex shell call's input: the JSON arguments (possibly
// cut short by the digest), or already the plain line.
export function codexShellCommand(input: string): string {
  const text = input.trim();
  if (!text.startsWith('{')) return text;
  try {
    const args = JSON.parse(text) as Record<string, unknown>;
    const c = args.command ?? args.cmd;
    if (Array.isArray(c)) return unwrapShell(c.map(String));
    if (typeof c === 'string') return c;
    return '';
  } catch {
    // truncated JSON: take the string value of "cmd" / "command"
    const m = /"(?:cmd|command)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text);
    if (!m) return '';
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1];
    }
  }
}

const PATCH_FILE = /^\*\*\* (?:Update|Add|Delete) File:\s*(.+?)\s*$/gm;

// The files a patch names, in order, once each. Accepts the raw patch text or
// what the digest keeps of it (one path per line).
export function patchFiles(input: string): string[] {
  const named = [...input.matchAll(PATCH_FILE)].map((m) => m[1]);
  const files = named.length
    ? named
    : input.includes('*** Begin Patch')
      ? []
      : input
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
  return [...new Set(files)];
}
