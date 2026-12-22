export interface MimeEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Readonly<Record<string, string>>;
}

const CRLF = '\r\n';
const BASE64_LINE = 76;
/** Bytes per encoded word: with its wrapping it has to stay within 75 characters. */
const ENCODED_WORD_BYTES = 45;

/** A whole message for SendRawEmail, the only SES v1 call that takes headers of our own. */
export function buildMimeEmail({ from, to, subject, html, text, headers = {} }: MimeEmail, boundary: string): string {
  const part = (type: string, content: string): string => [
    `--${boundary}`,
    `Content-Type: ${type}; charset=UTF-8`,
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(content),
  ].join(CRLF);

  return [
    `From: ${oneLine(from)}`,
    `To: ${oneLine(to)}`,
    `Subject: ${encodeHeader(subject)}`,
    ...Object.entries(headers).map(([name, value]) => `${name}: ${oneLine(value)}`),
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    part('text/plain', text),
    part('text/html', html),
    `--${boundary}--`,
    '',
  ].join(CRLF);
}

function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ');
}

function base64Lines(content: string): string {
  return Buffer.from(content, 'utf-8').toString('base64').match(new RegExp(`.{1,${BASE64_LINE}}`, 'g'))?.join(CRLF) ?? '';
}

function encodeHeader(value: string): string {
  const words: string[] = [];
  let word = '';
  for (const char of oneLine(value)) {
    if (Buffer.byteLength(word + char) > ENCODED_WORD_BYTES) {
      words.push(word);
      word = '';
    }
    word += char;
  }
  words.push(word);
  return words.map(w => `=?UTF-8?B?${Buffer.from(w, 'utf-8').toString('base64')}?=`).join(`${CRLF} `);
}
