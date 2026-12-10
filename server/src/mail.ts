/** Minimal SMTP mailer — no dependencies.
 *
 * SMTP_URL forms:
 *   smtp://user:pass@host:587          EHLO → STARTTLS (if offered) → AUTH LOGIN
 *   smtp://host:25?tls=none            plain, no TLS (local relays, tests)
 *   smtps://user:pass@host:465         implicit TLS
 *
 * Without SMTP_URL the mailer prints the message to the server log, so flows
 * like password reset stay usable in development: the link shows up in
 * `docker compose logs app`.
 */
import { createConnection, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

export interface Mailer {
  kind: 'smtp' | 'console';
  send(to: string, subject: string, text: string): Promise<void>;
}

const CRLF = '\r\n';

class SmtpSession {
  private buf = '';
  private lines: string[] = [];
  private waiters: { resolve(reply: string): void; reject(e: Error): void }[] = [];
  constructor(private socket: Socket) {
    socket.on('data', (d) => {
      this.buf += d.toString('utf8');
      let i;
      while ((i = this.buf.indexOf(CRLF)) >= 0) {
        const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 2);
        this.lines.push(line);
        // multiline replies: "250-..." continues, "250 ..." ends the reply
        if (/^\d{3}-/.test(line)) continue;
        this.waiters.shift()?.resolve(this.lines.splice(0).join('\n'));
      }
    });
    socket.on('error', (e) => { for (const w of this.waiters.splice(0)) w.reject(e); });
    socket.on('close', () => { for (const w of this.waiters.splice(0)) w.reject(new Error('SMTP connection closed')); });
  }
  detach() { this.socket.removeAllListeners('data'); }
  read(): Promise<string> { return new Promise((resolve, reject) => this.waiters.push({ resolve, reject })); }
  async cmd(line: string, okPrefix: RegExp): Promise<string> {
    this.socket.write(line + CRLF);
    const reply = await this.read();
    if (!okPrefix.test(reply)) throw new Error(`SMTP: "${line.startsWith('AUTH') ? 'AUTH …' : line.slice(0, 40)}" answered ${reply.slice(0, 120)}`);
    return reply;
  }
}

async function smtpSend(urlStr: string, from: string, to: string, subject: string, text: string) {
  const url = new URL(urlStr);
  const secure = url.protocol === 'smtps:';
  const port = Number(url.port) || (secure ? 465 : 587);
  const host = url.hostname;
  const wantTls = secure ? 'implicit' : (url.searchParams.get('tls') === 'none' ? 'none' : 'starttls');
  const user = decodeURIComponent(url.username || ''), pass = decodeURIComponent(url.password || '');

  const raw: Socket = await new Promise((resolve, reject) => {
    const s = secure
      ? tlsConnect({ host, port, servername: host }, () => resolve(s))
      : createConnection({ host, port }, () => resolve(s));
    s.setTimeout(15000, () => { s.destroy(new Error('SMTP timeout')); });
    s.once('error', reject);
  });

  let ses = new SmtpSession(raw);
  const greet = await ses.read();
  if (!greet.startsWith('220')) throw new Error('SMTP greeting failed: ' + greet.slice(0, 120));
  const ehlo = await ses.cmd('EHLO isodraw', /^250/);

  if (wantTls === 'starttls' && /STARTTLS/i.test(ehlo)) {
    await ses.cmd('STARTTLS', /^220/);
    ses.detach();
    const tls = tlsConnect({ socket: raw, servername: host });
    await new Promise<void>((resolve, reject) => { tls.once('secureConnect', resolve); tls.once('error', reject); });
    ses = new SmtpSession(tls);
    await ses.cmd('EHLO isodraw', /^250/);
  }
  if (user) {
    await ses.cmd('AUTH LOGIN', /^334/);
    await ses.cmd(Buffer.from(user).toString('base64'), /^334/);
    await ses.cmd(Buffer.from(pass).toString('base64'), /^235/);
  }
  const fromAddr = from.match(/<([^>]+)>/)?.[1] ?? from;
  await ses.cmd(`MAIL FROM:<${fromAddr}>`, /^250/);
  await ses.cmd(`RCPT TO:<${to}>`, /^250/);
  await ses.cmd('DATA', /^354/);
  const message = [
    `From: ${from}`, `To: ${to}`, `Subject: ${subject}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '',
    text.replace(/\r?\n/g, CRLF) // SMTP lines are CRLF-separated
  ].join(CRLF);
  const stuffed = message.split(CRLF).map((l) => (l.startsWith('.') ? '.' + l : l)).join(CRLF); // dot-stuffing
  await ses.cmd(stuffed + CRLF + '.', /^250/);
  raw.write('QUIT' + CRLF); raw.end();
}

export function createMailer(smtpUrl: string | undefined, from: string): Mailer {
  if (smtpUrl) return {
    kind: 'smtp',
    async send(to, subject, text) { await smtpSend(smtpUrl, from, to, subject, text); }
  };
  return {
    kind: 'console',
    async send(to, subject, text) {
      console.log(`[mail] (no SMTP_URL set — printing instead)\n[mail] To: ${to}\n[mail] Subject: ${subject}\n${text.split('\n').map((l) => '[mail] ' + l).join('\n')}`);
    }
  };
}
