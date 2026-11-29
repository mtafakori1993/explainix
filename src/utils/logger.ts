import * as vscode from 'vscode';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/**
 * Redacts anything that looks like a credential before it reaches the log.
 * API keys are additionally never logged by design: we only log lengths.
 */
export function redact(input: string): string {
  let out = input;
  out = out.replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***');
  out = out.replace(/(Bearer\s+)[^\s"']+/gi, '$1***');
  out = out.replace(/((?:api[_-]?key|token|secret|password|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1***');
  return out;
}

class ExplainixLogger {
  private channel: vscode.OutputChannel | undefined;
  private level: LogLevel = 'info';

  init(): void {
    if (!this.channel) {
      this.channel = vscode.window.createOutputChannel('Explainix');
    }
  }

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  show(): void {
    this.channel?.show();
  }

  debug(msg: string): void {
    this.write('debug', msg);
  }

  info(msg: string): void {
    this.write('info', msg);
  }

  warn(msg: string): void {
    this.write('warn', msg);
  }

  error(msg: string, err?: unknown): void {
    let text = msg;
    if (err instanceof Error) {
      text += ` — ${err.name}: ${redact(err.message)}`;
    }
    this.write('error', text);
  }

  private write(level: LogLevel, msg: string): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.level]) {
      return;
    }
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${redact(msg)}`;
    this.channel?.appendLine(line);
  }
}

export const logger = new ExplainixLogger();
