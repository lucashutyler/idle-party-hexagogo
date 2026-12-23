export const FAKE_SETTINGS = { clientId: 'client-1', clientSecret: 'secret-of-app', botToken: 'token-of-bot', appUrl: 'https://game.test' };

interface Call {
  path: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

interface Failure {
  part: string;
  status: number;
  body: object;
  times: number;
}

/** Stands in for Discord, answering the calls the game makes. A sign-in code is `<id>` or `<id>:<name>`. Nothing leaves the process. */
export class FakeDiscord {
  readonly calls: Call[] = [];
  readonly messages: { to: string; content: string }[] = [];
  /** Discord ids that take no messages from the bot. */
  readonly closed = new Set<string>();
  private readonly nonces = new Set<string>();
  private failures: Failure[] = [];

  readonly fetch = async (url: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const target = new URL(url instanceof Request ? url.url : url);
    if (target.origin !== 'https://discord.com') throw new Error('not Discord');
    const path = target.pathname.replace('/api/v10', '');
    const call: Call = { path, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: String(init.body ?? '') };
    this.calls.push(call);
    const failure = this.failures.find(({ part, times }) => times > 0 && path.includes(part));
    if (failure) {
      failure.times--;
      if (failure.status === 0) throw new TypeError('fetch failed');
      return json(failure.body, failure.status);
    }
    return this.answer(call);
  };

  /** The next `times` calls whose path holds `part` fail. Status 0 means no answer. */
  fail(part: string, status: number, body: object = {}, times = 1): void {
    this.failures.push({ part, status, body, times });
  }

  textsTo(id: string): string[] {
    return this.messages.filter(({ to }) => to === id).map(({ content }) => content);
  }

  private answer({ path, headers, body }: Call): Response {
    if (path === '/oauth2/token/revoke') return json({});
    if (path === '/oauth2/token') return json({ access_token: `access-${new URLSearchParams(body).get('code')}`, token_type: 'Bearer', scope: 'identify' });
    if (path === '/users/@me') {
      const [id, name] = headers.Authorization.replace('Bearer access-', '').split(':');
      return json({ id, username: `user${id}`, global_name: name ?? null });
    }
    if (path === '/users/@me/channels') return json({ id: `dm-${(JSON.parse(body) as { recipient_id: string }).recipient_id}` });
    const to = /^\/channels\/dm-(\d+)\/messages$/.exec(path)?.[1];
    if (!to) return json({ code: 10003 }, 404);
    if (this.closed.has(to)) return json({ code: 50278, message: 'no mutual guilds' }, 403);
    const { content, nonce } = JSON.parse(body) as { content: string; nonce: string };
    if (!this.nonces.has(nonce)) this.messages.push({ to, content });
    this.nonces.add(nonce);
    return json({ id: 'm1' });
  }
}

function json(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}
