import { redact } from "./redact.mjs";

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[91m",
  green: "\x1b[92m",
  yellow: "\x1b[93m",
  cyan: "\x1b[96m",
  white: "\x1b[97m",
};

/**
 * Prints the 1Claw ASCII banner with a red "1" and white "Claw".
 */
export function printBanner() {
  const lines = [
    ["   ██╗  ", " ██████╗██╗      █████╗ ██╗    ██╗"],
    ["  ███║  ", "██╔════╝██║     ██╔══██╗██║    ██║"],
    ["  ╚██║  ", "██║     ██║     ███████║██║ █╗ ██║"],
    ["   ██║  ", "██║     ██║     ██╔══██║██║███╗██║"],
    ["   ██║  ", "╚██████╗███████╗██║  ██║╚███╔███╔╝"],
    ["   ╚═╝  ", " ╚═════╝╚══════╝╚═╝  ╚═╝ ╚══╝╚══╝ "],
  ];

  console.log("");
  for (const [onePart, clawPart] of lines) {
    console.log(`${ANSI.bold}${ANSI.red}${onePart}${ANSI.white}${clawPart}${ANSI.reset}`);
  }
  console.log(`${ANSI.dim}  tipjar - Sepolia Discord Tip Bot powered by 1Claw Intents API${ANSI.reset}\n`);
}

function writeLog(stream, levelColor, levelLabel, msg) {
  const ts = new Date().toISOString();
  stream.write(`${ANSI.dim}[${ts}]${ANSI.reset} ${levelColor}${levelLabel}${ANSI.reset}  ${redact(msg)}\n`);
}

export const log = {
  info(msg) {
    writeLog(process.stdout, ANSI.cyan, "INFO", msg);
  },
  success(msg) {
    writeLog(process.stdout, ANSI.green, "OK  ", msg);
  },
  warn(msg) {
    writeLog(process.stderr, ANSI.yellow, "WARN", msg);
  },
  error(msg) {
    writeLog(process.stderr, ANSI.red, "ERR ", msg);
  },
};
