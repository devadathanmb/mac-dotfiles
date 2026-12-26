/** One shell word after quote removal. Literal dollar signs are kept as "\$". */
export type Word = { text: string; quoted: boolean; glob: boolean };
export type Command = { words: Word[]; heredocs: string[] };

type Heredoc = { delimiter: string; expands: boolean; stripTabs: boolean; command: Command };

const newCommand = (): Command => ({ words: [], heredocs: [] });
const literal = (text: string) => text.replaceAll("$", "\\$");

/**
 * Splits a Bash script into simple commands, including those nested in
 * substitutions, subshells and heredocs. It finds words, not grammar: keywords
 * such as "for" and "do" stay in the word list.
 */
class Parser {
  readonly commands: Command[] = [];
  private readonly source: string;
  private position = 0;
  private command = newCommand();
  private word: Word | undefined;
  private heredocOperator: { stripTabs: boolean } | undefined;
  private pendingHeredocs: Heredoc[] = [];

  constructor(source: string) {
    this.source = source;
  }

  parseScript(): Command[] {
    this.parseList(false);
    return this.commands;
  }

  /** Heredoc bodies are text, except for the substitutions inside them. */
  parseHeredocBody(): Command[] {
    while (this.position < this.source.length) {
      const char = this.source.charAt(this.position);
      if (char === "\\") this.position += 2;
      else if (char === "$") this.parseExpansion(true);
      else if (char === "\x60") this.parseBackticks();
      else this.position++;
    }
    return this.commands;
  }

  private parseList(nested: boolean): void {
    while (this.position < this.source.length) {
      const char = this.source.charAt(this.position);
      const rest = this.source.slice(this.position, this.position + 3);
      if (char === ")") {
        this.position++;
        this.endCommand();
        if (nested) return;
      } else if (char === "(") {
        this.endCommand();
        this.position++;
        this.parseList(true);
      } else if (char === "\n") {
        this.position++;
        this.endCommand();
        this.readHeredocs();
      } else if (";&|".includes(char)) {
        this.position++;
        this.endCommand();
      } else if (/\s/.test(char)) {
        this.position++;
        this.endWord();
      } else if (char === "#" && !this.word) {
        const end = this.source.indexOf("\n", this.position);
        this.position = end < 0 ? this.source.length : end;
      } else if (/^[<>]\(/.test(rest)) {
        this.position += 2;
        this.parseSubstitution();
      } else if (char === "<" || char === ">") {
        this.parseRedirect(rest);
      } else {
        this.parseWordPart(char);
      }
    }
    if (nested) throw new SyntaxError("Unterminated parenthesis");
    this.endCommand();
  }

  private parseRedirect(rest: string): void {
    this.endWord();
    if (rest === "<<<") this.position += 3;
    else if (rest.startsWith("<<")) {
      this.heredocOperator = { stripTabs: rest === "<<-" };
      this.position += this.heredocOperator.stripTabs ? 3 : 2;
    } else this.position += rest[1] === "&" ? 2 : 1;
  }

  private parseWordPart(char: string): void {
    if (char === "\\") {
      const next = this.source.charAt(this.position + 1);
      this.position += 2;
      if (next !== "\n") this.append(literal(next));
    } else if (char === "'") {
      this.position++;
      this.parseSingleQuoted(this.source.indexOf("'", this.position));
    } else if (char === '"') this.parseDoubleQuoted();
    else if (char === "$") this.parseExpansion(false);
    else if (char === "\x60") this.parseBackticks();
    else {
      this.position++;
      const startsPath = !this.word || this.word.text.endsWith("=");
      const isHome =
        char === "~" &&
        startsPath &&
        /^(?:[/\s;&|)]|$)/.test(this.source.slice(this.position, this.position + 1));
      this.append(isHome ? "$HOME" : char, { glob: "*?[{".includes(char) });
    }
  }

  private parseSingleQuoted(end: number): void {
    if (end < 0) throw new SyntaxError("Unterminated quote");
    this.append(literal(this.source.slice(this.position, end)), { quoted: true });
    this.position = end + 1;
  }

  private parseDoubleQuoted(): void {
    this.position++;
    this.append("", { quoted: true });
    while (this.position < this.source.length) {
      const char = this.source.charAt(this.position);
      if (char === '"') {
        this.position++;
        return;
      }
      if (char === "$") this.parseExpansion(true);
      else if (char === "\x60") this.parseBackticks();
      else if (char === "\\" && /[$\x60"\\\n]/.test(this.source.charAt(this.position + 1))) {
        const next = this.source.charAt(this.position + 1);
        this.position += 2;
        if (next !== "\n") this.append(literal(next));
      } else {
        this.position++;
        this.append(char);
      }
    }
    throw new SyntaxError("Unterminated quote");
  }

  private parseExpansion(inQuotes: boolean): void {
    const next = this.source.charAt(this.position + 1);
    // Arithmetic is not a script: its "<<" would read as a heredoc.
    const arithmetic = /^\$\(\([^()]*\)\)/.exec(this.source.slice(this.position));
    if (arithmetic) {
      this.position += arithmetic[0].length;
      this.append("$()");
    } else if (next === "(") {
      this.position += 2;
      this.parseSubstitution();
    } else if (next === "{") {
      const end = this.source.indexOf("}", this.position);
      if (end < 0) throw new SyntaxError("Unterminated expansion");
      const text = this.source.slice(this.position, end + 1);
      this.commands.push(...new Parser(text.slice(2, -1)).parseHeredocBody());
      this.position = end + 1;
      this.append(text);
    } else if (next === "'" && !inQuotes) {
      this.position += 2;
      const length = this.source.slice(this.position).search(/(?<!\\)(?:\\\\)*'/);
      this.parseSingleQuoted(length < 0 ? -1 : this.source.indexOf("'", this.position + length));
    } else {
      this.position++;
      this.append("$");
    }
  }

  private parseSubstitution(): void {
    const { command, word, heredocOperator } = this;
    this.command = newCommand();
    this.word = undefined;
    this.heredocOperator = undefined;
    this.parseList(true);
    Object.assign(this, { command, word, heredocOperator });
    this.append("$()");
  }

  private parseBackticks(): void {
    const match = /^\x60((?:\\[^]|[^\\\x60])*)\x60/.exec(this.source.slice(this.position));
    if (!match) throw new SyntaxError("Unterminated backtick");
    this.commands.push(...parseShell(match[1]!.replace(/\\([$\x60\\])/g, "$1")));
    this.position += match[0].length;
    this.append("$()");
  }

  private readHeredocs(): void {
    for (const { delimiter, expands, stripTabs, command } of this.pendingHeredocs.splice(0)) {
      const lines: string[] = [];
      while (this.position < this.source.length) {
        const end = this.source.indexOf("\n", this.position);
        const line = this.source.slice(this.position, end < 0 ? undefined : end);
        this.position = end < 0 ? this.source.length : end + 1;
        if ((stripTabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
        lines.push(line);
      }
      const body = lines.join("\n");
      command.heredocs.push(body);
      if (expands) this.commands.push(...new Parser(body).parseHeredocBody());
    }
  }

  private append(text: string, { quoted = false, glob = false } = {}): void {
    this.word ??= { text: "", quoted: false, glob: false };
    this.word.text += text;
    this.word.quoted ||= quoted;
    this.word.glob ||= glob;
  }

  private endWord(): void {
    if (!this.word) return;
    if (this.heredocOperator) {
      const { text: delimiter, quoted } = this.word;
      this.pendingHeredocs.push({
        delimiter,
        expands: !quoted,
        ...this.heredocOperator,
        command: this.command,
      });
      this.heredocOperator = undefined;
    } else this.command.words.push(this.word);
    this.word = undefined;
  }

  private endCommand(): void {
    this.endWord();
    if (this.command.words.length) this.commands.push(this.command);
    this.command = newCommand();
  }
}

/** Throws a SyntaxError when quotes or substitutions are unterminated. */
export function parseShell(source: string): Command[] {
  return new Parser(source).parseScript();
}

const PREFIXES = new Set([
  "!",
  "{",
  "command",
  "do",
  "elif",
  "else",
  "env",
  "exec",
  "if",
  "nohup",
  "then",
  "time",
  "until",
  "while",
  "xargs",
]);

/** The program a command runs and its arguments, ignoring assignments and wrappers. */
export function programOf({ words }: Command): { name: string; args: Word[] } | undefined {
  const start = words.findIndex(
    ({ text }) => !PREFIXES.has(text) && !/^(?:-|\d+$|\w+=)/.test(text),
  );
  const [program, ...args] = start < 0 ? [] : words.slice(start);
  return program && { name: program.text.split("/").at(-1)!, args };
}
