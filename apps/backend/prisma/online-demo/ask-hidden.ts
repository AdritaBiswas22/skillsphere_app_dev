import type { ReadStream } from 'node:tty';

/**
 * Asks for a secret in the terminal without showing it. Unlike a command or a
 * variable typed into PowerShell, it doesn't end up in the command history.
 */
export function askHidden(
  question: string,
  input: Pick<
    ReadStream,
    'isTTY' | 'setRawMode' | 'on' | 'off' | 'resume' | 'pause'
  > = process.stdin,
  write: (text: string) => void = (text) => void process.stdout.write(text),
): Promise<string> {
  if (!input.isTTY) {
    return Promise.reject(new Error('Run this in a terminal window.'));
  }
  return new Promise((resolve, reject) => {
    let answer = '';
    const finish = (done: () => void) => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      write('\n');
      done();
    };
    const onData = (data: Buffer) => {
      for (const character of data.toString('utf8')) {
        if (character === '\r' || character === '\n') {
          return finish(() => resolve(answer));
        }
        if (character === '\u0003') {
          return finish(() => reject(new Error('Cancelled.')));
        }
        if (character === '\u007f' || character === '\b') {
          answer = answer.slice(0, -1);
        } else if (character >= ' ') answer += character;
      }
    };
    write(question);
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}
