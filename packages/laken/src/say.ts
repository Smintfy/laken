// The marks Next prints, so the launcher's lines read like the server's own.
export const say = (line: string): void => { process.stdout.write(`${line}\n`); };
export const warn = (line: string): void => { process.stderr.write(` ⚠ ${line}\n`); };
export const fail = (line: string): void => { process.stderr.write(` ⨯ ${line}\n`); };
