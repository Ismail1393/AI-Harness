// Finds the commands in a shell line that open a pull or merge request.
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';

const CHANGES_THE_COMMIT = ['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'pull', 'reset', 'checkout', 'switch'];

/**
 * Returns one entry per request the line would open:
 *   dir             the folder the command runs in
 *   branch          the branch the request is for, or "HEAD" for the current one
 *   commitsFirst    true when the same line changes the commit before opening the request
 */
export function findRequests(line, startDir) {
  const requests = [];
  let dir = startDir;
  let commitsFirst = false;

  for (const words of splitCommands(line)) {
    if (words[0] === 'cd') {
      dir = resolveFolder(dir, words[1]);
      continue;
    }
    const isGit = basename(words[0]) === 'git';
    const branch = requestedBranch(words);
    if (branch) {
      const commandDir = isGit ? resolveFolder(dir, optionValue(words, '-C')) : dir;
      requests.push({ dir: commandDir, branch, commitsFirst });
    }
    if (isGit && CHANGES_THE_COMMIT.includes(gitArguments(words)[0])) commitsFirst = true;
  }
  return requests;
}

// A folder that can't be known without running the shell, such as "$DIR", counts as no move.
function resolveFolder(from, folder) {
  if (!folder || folder === '-' || folder.includes('$')) return from;
  return resolve(from, folder.replace(/^~(?=\/|$)/, homedir()));
}

// ---- Which commands open a request ----

/** The branch a command opens a request for ("HEAD" for the current one), or null if it opens none. */
function requestedBranch(words) {
  switch (basename(words[0])) {
    case 'git': return branchFromGitPush(gitArguments(words));
    case 'gh': return branchFromCli(words, { group: 'pr', branchOptions: ['--head', '-H'] });
    case 'glab': return branchFromCli(words, { group: 'mr', branchOptions: ['--source-branch', '-s'] });
    default: return null;
  }
}

// GitLab opens a merge request for "git push -o merge_request.create".
function branchFromGitPush(args) {
  const createsRequest = args.some((word) => /^(-o|--push-option=)?merge_request\.create/.test(word));
  if (args[0] !== 'push' || !createsRequest) return null;

  const names = withoutOptions(args.slice(1), '-o', '--push-option', '--repo').filter((word) => !word.startsWith('-'));
  const refspec = names[1]; // names[0] is the remote
  if (!refspec) return 'HEAD';
  const source = refspec.replace(/^\+/, '').split(':')[0];
  return source || 'HEAD';
}

function branchFromCli(words, { group, branchOptions }) {
  const args = withoutOptions(words.slice(1), '-R', '--repo');
  const onlyLooks = ['--help', '-h', '--dry-run'].some((option) => args.includes(option));
  if (onlyLooks) return null;

  const [command, action] = args;
  if (command === group && ['create', 'new'].includes(action)) return optionValue(args, ...branchOptions) ?? 'HEAD';
  if (group === 'mr' && command === 'stack' && action === 'sync') return 'HEAD';
  if (command === 'api') return branchFromApiCall(args);
  return null;
}

function branchFromApiCall(args) {
  if (args.includes('graphql')) {
    const createsRequest = args.some((word) => /createPullRequest|mergeRequestCreate/.test(word));
    return createsRequest ? 'HEAD' : null;
  }
  const createsAtUrl = args.some((word) => /\/(pulls|merge_requests)\/?(\?.*)?$/.test(word));
  if (!createsAtUrl || apiMethod(args) !== 'POST') return null;

  for (const word of args) {
    const field = word.match(/(?:^|=)(?:head|source_branch)=(.+)/);
    if (field) return field[1];
  }
  return 'HEAD';
}

// gh and glab send a POST as soon as a field is given, unless a method is named.
function apiMethod(args) {
  const named = optionValue(args, '--method', '-X');
  if (named) return named.toUpperCase();
  const sendsFields = args.some((word) => /^(-f|-F|--field|--raw-field|--input|--form)/.test(word));
  return sendsFields ? 'POST' : 'GET';
}

// ---- Options ----

const gitArguments = (words) => withoutOptions(words.slice(1), '-C', '-c');

/** The value of the first option found, written as "--name value", "--name=value", "-n value" or "-nvalue". */
function optionValue(words, ...names) {
  for (const [index, word] of words.entries()) {
    for (const name of names) {
      if (word === name) return words[index + 1];
      if (word.startsWith(`${name}=`)) return word.slice(name.length + 1);
      const isShort = !name.startsWith('--');
      if (isShort && word.startsWith(name) && !word.startsWith('--')) return word.slice(name.length);
    }
  }
  return undefined;
}

/** The words without these options and their values. */
function withoutOptions(words, ...names) {
  return words.filter((word, index) => {
    const isOption = names.some((name) => word === name || word.startsWith(`${name}=`));
    const isValue = names.includes(words[index - 1]);
    return !isOption && !isValue;
  });
}

// ---- Splitting a shell line ----

/**
 * Splits a shell line into simple commands, each a list of words. It follows quotes, comments, heredocs,
 * $(...) and backticks. It's good enough to find a command, not a full shell.
 */
export function splitCommands(line) {
  const text = removeHeredocs(line);
  const commands = [];
  let position = 0;

  // Reads commands up to the closing character, or to the end. Calls itself for $(...) and backticks.
  function readUntil(closing) {
    let words = [];
    let word = null; // null between words, so that "" still counts as a word
    let quote = null;
    let openParentheses = 0;

    const add = (characters) => { word = (word ?? '') + characters; };
    const endWord = () => {
      if (word !== null) words.push(word);
      word = null;
    };
    const endCommand = () => {
      endWord();
      if (words.length) commands.push(words);
      words = [];
    };

    for (; position < text.length; position++) {
      const character = text[position];
      const next = text[position + 1];

      if (quote === "'") {
        if (character === "'") quote = null;
        else add(character);
      } else if (character === '\\') {
        position++;
        if (next !== '\n') add(next ?? '');
      } else if (character === '$' && next === '(') {
        position += 2;
        readUntil(')');
        add('$()');
      } else if (character === '`') {
        if (closing === '`') break;
        position++;
        readUntil('`');
        add('$()');
      } else if (quote === '"') {
        if (character === '"') quote = null;
        else add(character);
      } else if (character === '"' || character === "'") {
        quote = character;
        add('');
      } else if (character === '#' && word === null) {
        while (position + 1 < text.length && text[position + 1] !== '\n') position++;
      } else if (character === '(') {
        openParentheses++;
        endCommand();
      } else if (character === ')') {
        if (closing === ')' && openParentheses === 0) break;
        openParentheses--;
        endCommand();
      } else if (character === '&' && text[position - 1] === '>') {
        add(character); // part of "2>&1", not a separator
      } else if (';|&\n'.includes(character)) {
        endCommand();
      } else if (/\s/.test(character)) {
        endWord();
      } else {
        add(character);
      }
    }
    endCommand();
  }

  readUntil(null);
  return commands.flatMap(unwrap);
}

// Drops the text of <<EOF ... EOF, but keeps what follows <<EOF on its own line.
function removeHeredocs(line) {
  return line.replace(/(?<!<)<<-?[ \t]*(['"]?)([\w-]+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?![\w-])/g, ' $3');
}

const WORDS_BEFORE_A_COMMAND = ['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{', 'time', 'command', 'exec', 'env', 'nohup', 'sudo'];

/** Gets to the real command inside "X=1 cmd", "if cmd", "timeout 60 cmd", "bash -c 'cmd'" and "eval cmd". */
function unwrap(words) {
  const isPrefix = (word) => WORDS_BEFORE_A_COMMAND.includes(word) || /^\w+=/.test(word);
  const start = words.findIndex((word) => !isPrefix(word));
  if (start === -1) return [];

  const command = words.slice(start);
  const name = basename(command[0]);

  if (name === 'timeout') {
    const duration = command.findIndex((word, index) => index > 0 && /^[\d.]+[smhd]?$/.test(word));
    return duration === -1 ? [] : unwrap(command.slice(duration + 1));
  }
  if (name === 'eval') return splitCommands(command.slice(1).join(' '));
  if (/^(ba|z|da)?sh$/.test(name)) {
    const option = command.findIndex((word) => /^-\w*c$/.test(word));
    if (option !== -1) return splitCommands(command[option + 1] ?? '');
  }
  return [command];
}
