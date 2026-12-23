import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGAIN_MS, RealtimeClient, type ConnectionStatus } from './realtime';
import { SeenEvents } from './seen-events';

/**
 * A connection as the phone sees one: `connect` asks who it is, and what the
 * server then says is said by the test.
 */
const sockets: FakeSocket[] = [];
class FakeSocket {
  private readonly listeners = new Map<string, Array<(...args: never[]) => void>>();
  connected = false;
  /** Who each connection was made as, in order. */
  readonly madeAs: unknown[] = [];
  readonly emitted: string[] = [];

  constructor(readonly options: { auth: (answer: (data: object) => void) => void }) {
    sockets.push(this);
  }

  on(event: string, listener: (...args: never[]) => void): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }

  hear(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...(args as never[]));
  }

  emit(event: string, body: { channel?: string }): void {
    this.emitted.push(`${event} ${body.channel ?? ''}`);
  }

  /** What the library does on its own, first and after every loss. */
  connect(): this {
    this.options.auth((data) => {
      this.madeAs.push(data);
      this.connected = true;
      this.hear('connect');
    });
    return this;
  }

  disconnect(): this {
    if (this.connected) {
      this.connected = false;
      this.hear('disconnect', 'io client disconnect');
    }
    return this;
  }

  close(): this {
    this.connected = false;
    return this;
  }
}

vi.mock('socket.io-client', () => ({
  io: (_url: string, options: ConstructorParameters<typeof FakeSocket>[0]) => {
    const socket = new FakeSocket(options);
    socket.connect();
    return socket;
  },
}));

function open(tokens: Array<string | null | Error>) {
  const statuses: ConnectionStatus[] = [];
  const resnapshot = vi.fn();
  const token = vi.fn(async () => {
    const next = tokens.length > 1 ? tokens.shift() : tokens[0];
    if (next instanceof Error) throw next;
    return next ?? null;
  });
  const client = new RealtimeClient('https://example.test', new SeenEvents(10), token);
  client.connect({
    onFrame: () => undefined,
    onStatus: (status) => void statuses.push(status),
    onResnapshot: resnapshot,
  });
  return { client, statuses, resnapshot, token };
}

const settled = () => vi.advanceTimersByTimeAsync(0);
const socket = () => sockets.at(-1)!;

describe('the phone’s connection, for as long as it is open', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sockets.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it('asks for a token each time it connects, not once', async () => {
    open(['first', 'second']);
    await settled();
    expect(socket().madeAs).toEqual([{ token: 'first' }]);
    // Lost and found again by the library: a new connection, and a new token.
    socket().hear('disconnect', 'transport close');
    socket().connect();
    await settled();
    expect(socket().madeAs).toEqual([{ token: 'first' }, { token: 'second' }]);
  });

  it('comes back as somebody when the server says the token ran out', async () => {
    const { statuses, resnapshot } = open(['first', 'second']);
    await settled();
    expect(statuses).toEqual(['connecting', 'live']);

    socket().hear('error', { code: 'TOKEN_EXPIRED', message: 'reconnect with a fresh one' });
    await settled();
    expect(socket().madeAs).toEqual([{ token: 'first' }, { token: 'second' }]);
    // Everything private is asked for again, and read again: what was missed was missed.
    expect(socket().emitted.filter((line) => line === 'subscribe pnl')).toHaveLength(2);
    expect(resnapshot).toHaveBeenCalledTimes(2);
    // Nobody lost a connection, so nobody is told that prices may be stale.
    expect(statuses).toEqual(['connecting', 'live', 'live']);
  });

  it('does not spin with a server that will not know it', async () => {
    const { client } = open(['no good']);
    await settled();
    for (let time = 0; time < 5; time += 1) {
      socket().hear('error', { code: 'UNAUTHENTICATED' });
      await settled();
    }
    // Once at once, and the next only after a while.
    expect(socket().madeAs).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    expect(socket().madeAs).toHaveLength(3);
    client.disconnect();
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 3);
    expect(socket().madeAs).toHaveLength(3);
  });

  it('shows prices with no token, and goes on asking for one', async () => {
    // The renewal had no answer: a request lost while the socket got through.
    open([new Error('offline'), null, 'back']);
    await settled();
    expect(socket().madeAs.slice(0, 1)).toEqual([{}]);
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    expect(socket().madeAs.at(-1)).toEqual({ token: 'back' });
    const count = socket().madeAs.length;
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 5);
    expect(socket().madeAs).toHaveLength(count);
  });

  it('connects afresh when the app is in front again', async () => {
    const { client, resnapshot } = open(['first', 'second']);
    await settled();
    client.wake();
    await settled();
    expect(socket().madeAs).toEqual([{ token: 'first' }, { token: 'second' }]);
    expect(resnapshot).toHaveBeenCalledTimes(2);
  });

  it('says when the connection is lost, and is silent about an error that is not about it', async () => {
    const { statuses } = open(['first']);
    await settled();
    socket().hear('error', { code: 'RATE_LIMITED' });
    await settled();
    expect(socket().madeAs).toHaveLength(1);
    socket().hear('disconnect', 'ping timeout');
    expect(statuses.at(-1)).toBe('reconnecting');
  });
});
