/**
 * Stands in for LiveKit Cloud in tests: replaces `fetch`, so the real LiveKit SDK
 * runs. It behaves like the real service did when we tried it: rooms are never
 * created by entering, and revoking refuses every token from before that moment.
 */
interface FakeRoom {
  metadata: string;
  maxParticipants?: number;
  people: Map<string, number>; // Who is inside, and since when.
}

const seconds = () => Math.floor(Date.now() / 1000);
const read = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as {
    sub: string;
    nbf: number;
    exp: number;
    video: { room: string };
  };

export class FakeLiveKit {
  readonly rooms = new Map<string, FakeRoom>();
  readonly calls: string[] = [];
  /** The requests that fail, for example "DeleteRoom", or all of them. */
  broken: RegExp | null = null;
  private readonly revoked = new Map<string, number>();

  reset(): void {
    this.rooms.clear();
    this.revoked.clear();
    this.calls.length = 0;
    this.broken = null;
  }

  /** A student connects with a token. Returns whether LiveKit lets them in. */
  enter(token: string): boolean {
    const { sub, nbf, exp, video } = read(token);
    const room = this.rooms.get(video.room);
    const revoked = this.revoked.get(`${video.room} ${sub}`) ?? 0;
    if (!room || nbf < revoked || exp < seconds()) return false;
    room.people.set(sub, Date.now());
    return true;
  }

  leave(token: string): void {
    const { sub, video } = read(token);
    this.rooms.get(video.room)?.people.delete(sub);
  }

  /** Who is in the room of this token. */
  inside(token: string): string[] {
    return [...(this.rooms.get(read(token).video.room)?.people.keys() ?? [])];
  }

  readonly fetch: typeof fetch = async (url, init) => {
    const method = (url as URL).pathname.split('/').pop() ?? '';
    this.calls.push(method);
    if (this.broken?.test(method)) {
      return new Response('LiveKit is down', { status: 503 });
    }
    const body = JSON.parse(init?.body as string) as Record<string, string>;
    const name = body.room ?? body.name;
    const room = this.rooms.get(name);
    const missing = () =>
      Response.json({ code: 'not_found', msg: 'missing' }, { status: 404 });

    switch (method) {
      case 'CreateRoom':
        if (!room) {
          this.rooms.set(name, {
            metadata: body.metadata,
            maxParticipants: Number(body.maxParticipants),
            people: new Map(),
          });
        }
        return Response.json({ name });
      case 'ListRooms':
        return Response.json({
          rooms: [...this.rooms]
            .map(([name, { metadata }]) => ({ name, metadata }))
            .filter(
              (found) => !body.names?.length || body.names.includes(found.name),
            ),
        });
      case 'ListParticipants':
        if (!room) return missing();
        return Response.json({
          participants: [...room.people].map(([identity, since]) => ({
            identity,
            joinedAtMs: String(since),
          })),
        });
      case 'UpdateRoomMetadata':
        if (!room) return missing();
        room.metadata = body.metadata;
        return Response.json({ name });
      case 'RemoveParticipant':
        this.revoked.set(
          `${name} ${body.identity}`,
          Number(body.revokeTokenTs),
        );
        room?.people.delete(body.identity);
        return Response.json({});
      case 'DeleteRoom':
        return this.rooms.delete(name) ? Response.json({}) : missing();
      default:
        throw new Error(`Not expected: ${method}`);
    }
  };
}
