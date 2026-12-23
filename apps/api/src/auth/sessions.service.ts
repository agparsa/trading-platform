import { Injectable, Logger } from '@nestjs/common';
import { DomainError, TradingErrorCode } from '@tp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit/audit.service';
import { EmailPort } from './email/email.port';
import { coarseIp, describeDevice } from './device';

/** How long after signing in somebody is still taken to be the one who did. */
export const RECENT_SIGN_IN_MS = 15 * 60_000;

export interface SessionSummary {
  /** The rotation family. One login, however many times its token has rotated. */
  id: string;
  device: string;
  ipAddress: string | null;
  signedInAt: string;
  lastSeenAt: string;
  expiresAt: string;
  /** True for the session making the request. */
  current: boolean;
}

export interface AddressSummary {
  ipAddress: string;
  /** What signed in from it, deduplicated: "Chrome on macOS", "Safari on iOS". */
  devices: string[];
  /** Distinct sign-ins (rotation families), not token rows. */
  sessions: number;
  firstSeenAt: string;
  lastSeenAt: string;
  /** Whether the request asking is coming from this address right now. */
  current: boolean;
  /** Whether one of those sign-ins is still live. */
  active: boolean;
}

/**
 * What the user can see and revoke.
 *
 * A session here is a **rotation family**, not a token row. One sign-in produces
 * one family and then a new row every fifteen minutes as the access token is
 * refreshed; showing those rows would present a user with ninety-six "sessions"
 * a day from one laptop, which is worse than showing nothing — it teaches them
 * the list is noise, and the whole value of the list is that they look at it.
 *
 * On §30, and on what this deliberately does not do: the only inputs are the
 * `User-Agent` header the browser already sends and the IP the connection
 * already arrived from, both of which have been stored against each token since
 * the first migration. No fingerprinting, no location lookup, no correlation
 * with anything outside this table. The question a person is trying to answer is
 * "is one of these not me", and a browser name, a rough IP and a timestamp
 * answer it. A device hash would be more precise and would answer nothing.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly email: EmailPort,
  ) {}

  /**
   * The user's live sessions, newest first.
   *
   * A family counts as live while it holds at least one token that is neither
   * revoked nor expired. `currentFamilyId` marks the caller's own so the UI can
   * label it — and so nobody has to guess which row not to revoke.
   */
  async list(userId: string, currentFamilyId: string | null = null): Promise<SessionSummary[]> {
    const now = new Date();

    /**
     * Liveness and history are two different questions, and answering them with
     * one query got this wrong.
     *
     * Rotation revokes the token it replaced. So the live rows are only ever the
     * *newest* token of each family — and a list built from them alone reports
     * every session as having begun at the last refresh. A laptop signed in on
     * Monday and still open on Friday would say "signed in fifteen minutes ago",
     * which is precisely the fact a user is looking at this list to check.
     *
     * So: the live rows say which sessions exist and what they look like now,
     * and a grouped query over the whole family says when each one began.
     */
    const live = await this.prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        familyId: true,
        userAgent: true,
        ipAddress: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    const newest = new Map<string, (typeof live)[number]>();
    for (const token of live) {
      // Rows arrive newest first, so the first one seen for a family is the one
      // that describes where that session is now.
      if (!newest.has(token.familyId)) newest.set(token.familyId, token);
    }
    if (newest.size === 0) return [];

    const spans = await this.prisma.refreshToken.groupBy({
      by: ['familyId'],
      where: { userId, familyId: { in: [...newest.keys()] } },
      _min: { createdAt: true },
    });
    const began = new Map(spans.map((row) => [row.familyId, row._min.createdAt]));

    return [...newest.values()]
      .map((token) => ({
        id: token.familyId,
        device: describeDevice(token.userAgent).label,
        ipAddress: token.ipAddress,
        signedInAt: (began.get(token.familyId) ?? token.createdAt).toISOString(),
        lastSeenAt: token.createdAt.toISOString(),
        expiresAt: token.expiresAt.toISOString(),
        current: token.familyId === currentFamilyId,
      }))
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  /**
   * Where this account has been signed in from — the IP history a Security
   * Centre owes its owner.
   *
   * Grouped by address rather than listed by session, because the question a
   * person brings to it is "have I ever been here?", and the answer to that is
   * a short list of places with a first and last date, not a long list of
   * mornings. The sessions list says what is open *now*; this says where the
   * account has *been*, for as long as token rows are kept.
   *
   * Two queries, both bounded: one grouping for the dates and counts, one
   * distinct scan for what each address's clients looked like. Neither reads
   * every rotation row into memory, which for a session refreshing every
   * fifteen minutes would be thousands.
   */
  async addresses(
    userId: string,
    currentAddress: string | undefined,
    now = new Date(),
  ): Promise<AddressSummary[]> {
    const grouped = await this.prisma.refreshToken.groupBy({
      by: ['ipAddress'],
      where: { userId, ipAddress: { not: null } },
      _min: { createdAt: true },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: 100,
    });
    if (grouped.length === 0) return [];
    const addresses = grouped.map((row) => row.ipAddress as string);

    const [clients, families, live] = await Promise.all([
      this.prisma.refreshToken.findMany({
        where: { userId, ipAddress: { in: addresses } },
        distinct: ['ipAddress', 'userAgent'],
        select: { ipAddress: true, userAgent: true },
      }),
      this.prisma.refreshToken.groupBy({
        by: ['ipAddress', 'familyId'],
        where: { userId, ipAddress: { in: addresses } },
      }),
      this.prisma.refreshToken.findMany({
        where: { userId, ipAddress: { in: addresses }, revokedAt: null, expiresAt: { gt: now } },
        distinct: ['ipAddress'],
        select: { ipAddress: true },
      }),
    ]);

    const devices = new Map<string, Set<string>>();
    for (const row of clients) {
      const address = row.ipAddress as string;
      const set = devices.get(address) ?? new Set<string>();
      set.add(describeDevice(row.userAgent).label);
      devices.set(address, set);
    }
    const sessionCounts = new Map<string, number>();
    for (const row of families) {
      const address = row.ipAddress as string;
      sessionCounts.set(address, (sessionCounts.get(address) ?? 0) + 1);
    }
    const stillLive = new Set(live.map((row) => row.ipAddress as string));

    return grouped.map((row) => {
      const address = row.ipAddress as string;
      return {
        ipAddress: address,
        devices: [...(devices.get(address) ?? [])].sort(),
        sessions: sessionCounts.get(address) ?? 0,
        firstSeenAt: (row._min.createdAt ?? now).toISOString(),
        lastSeenAt: (row._max.createdAt ?? now).toISOString(),
        current: currentAddress !== undefined && currentAddress === address,
        active: stillLive.has(address),
      };
    });
  }

  /**
   * Ends every live session that belongs to one installation.
   *
   * The other half of revoking a device. A lost handset that stops receiving
   * notifications but keeps its access is still a lost handset with access to
   * somebody's money — and that was the state of things until this existed: the
   * screen said "removed", the notifications stopped, and the thief carried on
   * trading.
   *
   * Returns how many were ended so the caller can say so. Nothing is thrown for
   * a device with no sessions: a browser-only account, or a phone signed out
   * already, is a perfectly ordinary case and not a failure to report.
   */
  async revokeByInstallation(userId: string, installationId: string): Promise<{ revoked: number }> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { userId, installationId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revoked: result.count };
  }

  /**
   * Ends one session.
   *
   * Scoped by `userId` in the same query that finds it, so a family id belonging
   * to somebody else is not found rather than being found and then refused. The
   * two are indistinguishable to the caller, which is the point.
   */
  async revoke(
    userId: string,
    familyId: string,
    context: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
  ): Promise<{ revoked: number }> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { userId, familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 0) {
      throw new DomainError(TradingErrorCode.RESOURCE_NOT_FOUND, 'No such active session');
    }

    await this.audit.record({
      actorId: userId,
      actorType: 'USER',
      action: 'SESSION_REVOKED',
      resourceType: 'Session',
      resourceId: familyId,
      after: { revokedTokens: result.count },
      requestId: context.requestId ?? null,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return { revoked: result.count };
  }

  /**
   * Refuses unless this very session began a moment ago.
   *
   * For the few things that need more than a session — which may be a laptop
   * left open on a desk — from somebody who has no password to be asked for,
   * because they came through a provider and never chose one. Signing in again
   * is the proof they do have.
   *
   * A session began when its *family* did. The newest token says only when the
   * page last refreshed, which is every few minutes for as long as it is open.
   */
  async assertRecent(userId: string, familyId: string): Promise<void> {
    const began = await this.prisma.refreshToken.aggregate({
      where: { userId, familyId },
      _min: { createdAt: true },
    });
    const at = began._min.createdAt;
    if (at !== null && Date.now() - at.getTime() <= RECENT_SIGN_IN_MS) return;
    throw new DomainError(
      TradingErrorCode.RECENT_SIGN_IN_REQUIRED,
      'For your safety, sign in again to do this',
    );
  }

  /**
   * Ends every session a user has.
   *
   * Used by an administrator suspending an account or forcing a sign-out, and
   * by the user themselves after changing a password. Returns how many refresh
   * tokens were revoked so the caller can say what actually happened rather
   * than "done".
   *
   * Note what it does *not* do: it does not touch access tokens, because those
   * are stateless and cannot be recalled. Whoever holds one keeps it until it
   * expires — which is why the access-token lifetime is short and why this is
   * always paired with whatever else the situation needs. Claiming otherwise
   * would be the more dangerous mistake: an administrator who believes a
   * compromised session is dead the instant they click, and stops looking.
   */
  async revokeAll(userId: string): Promise<number> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  /**
   * Notices a sign-in from a kind of device this account has not used before.
   *
   * Keyed on the device signature — browser and system, no version — and not on
   * the IP. An IP changes when a phone moves between cells; alerting on it would
   * produce several notices a day for an ordinary commuter, and a notice that
   * arrives several times a day is not read the day it matters.
   *
   * Called after the session has been issued, and deliberately never allowed to
   * fail the sign-in: a mail server being down is not a reason to lock a trader
   * out of their positions.
   */
  async noticeSignIn(
    user: { id: string; email: string },
    context: { userAgent?: string; ipAddress?: string; requestId?: string },
    justIssuedFamilyId: string,
  ): Promise<{ newDevice: boolean }> {
    try {
      const device = describeDevice(context.userAgent);

      const previous = await this.prisma.refreshToken.findMany({
        where: { userId: user.id, familyId: { not: justIssuedFamilyId } },
        select: { userAgent: true },
        // Bounded: an account with years of sessions must not read all of them
        // on every sign-in. The most recent are the ones that describe how this
        // person actually works.
        orderBy: { createdAt: 'desc' },
        take: 200,
      });

      const seen = new Set(previous.map((row) => describeDevice(row.userAgent).signature));
      if (seen.size === 0 || seen.has(device.signature)) return { newDevice: false };

      const where = coarseIp(context.ipAddress);
      await this.audit.record({
        actorId: user.id,
        actorType: 'USER',
        action: 'LOGIN_FROM_NEW_DEVICE',
        resourceType: 'Session',
        resourceId: justIssuedFamilyId,
        after: { device: device.label, ipAddress: context.ipAddress ?? null },
        requestId: context.requestId ?? null,
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      await this.email.send({
        to: user.email,
        subject: 'New sign-in to your trading account',
        text: [
          `Your account was signed into from ${device.label}${where === null ? '' : ` (${where})`}.`,
          '',
          'If this was you, nothing needs doing.',
          '',
          'If it was not, change your password now and end the session from',
          'Security in the terminal. Turning on two-factor authentication there',
          'means a password alone is no longer enough to sign in.',
        ].join('\n'),
      });

      return { newDevice: true };
    } catch (error) {
      // Never fails the sign-in. The user is already authenticated; refusing
      // them a session because a notice could not be sent would be a security
      // feature locking people out of their positions.
      this.logger.error(
        { userId: user.id, error: error instanceof Error ? error.message : 'unknown' },
        'Could not check or announce a new-device sign-in',
      );
      return { newDevice: false };
    }
  }
}
