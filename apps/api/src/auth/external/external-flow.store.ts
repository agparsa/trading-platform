import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ExternalProvider } from '@tp/shared-types';
import { RedisService } from '../../redis/redis.service';
import type { ExternalClaims } from './identity-provider';

/** Choosing an account, typing a password and answering a second factor, over there. */
const FLOW_SECONDS = 10 * 60;
/** Coming back, and typing an address or an invitation when one is asked for. */
const TICKET_SECONDS = 10 * 60;

/** A sign-in somebody has begun and not yet come back from. */
export interface PendingFlow {
  readonly tenantId: string;
  readonly provider: ExternalProvider;
  /** Where to return them: a page of ours, or the app. Decided when it began. */
  readonly returnTo: string;
  /**
   * SHA-256 of a secret that only the browser or phone that began this holds.
   * What comes back is useless without the secret, so a link somebody is sent
   * cannot sign them in to an account that is not theirs, and another app that
   * catches the phone's return address catches nothing it can use.
   */
  readonly challenge: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  /** Set when somebody signed in is connecting a provider, to whom. */
  readonly connectUserId: string | null;
}

/** A provider's answer, checked, waiting for the client that asked to collect it. */
export interface Ticket {
  readonly tenantId: string;
  readonly challenge: string;
  readonly claims: ExternalClaims;
  readonly connectUserId: string | null;
  readonly expiresAt: number;
}

export const newSecret = (): string => randomBytes(32).toString('base64url');
export const digestOf = (secret: string): string =>
  createHash('sha256').update(secret).digest('base64url');

/** Whether `secret` is what `challenge` was made from. */
export function answers(challenge: string, secret: string): boolean {
  const given = Buffer.from(digestOf(secret));
  const wanted = Buffer.from(challenge);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/**
 * The two short-lived records a provider sign-in leaves, each good once.
 *
 * In Redis because they live for minutes and must be readable from whichever
 * instance the person comes back to. Stored under the digest of the value that
 * names them, like every other token here: somebody who can read the keys still
 * cannot present one. Taking a record removes it in the same command, so two
 * requests with one value cannot both have it.
 */
@Injectable()
export class ExternalFlowStore {
  constructor(private readonly redis: RedisService) {}

  /** Remembers a sign-in that is leaving for the provider, and names it: the `state`. */
  async begin(flow: PendingFlow): Promise<string> {
    const state = newSecret();
    await this.redis.client.set(flowKey(state), JSON.stringify(flow), 'EX', FLOW_SECONDS);
    return state;
  }

  async takeFlow(state: string): Promise<PendingFlow | null> {
    return read<PendingFlow>(await this.redis.client.getdel(flowKey(state)));
  }

  async issueTicket(ticket: Omit<Ticket, 'expiresAt'>): Promise<string> {
    const name = newSecret();
    const record: Ticket = { ...ticket, expiresAt: Date.now() + TICKET_SECONDS * 1000 };
    await this.redis.client.set(ticketKey(name), JSON.stringify(record), 'EX', TICKET_SECONDS);
    return name;
  }

  async takeTicket(name: string): Promise<Ticket | null> {
    const ticket = read<Ticket>(await this.redis.client.getdel(ticketKey(name)));
    return ticket === null || ticket.expiresAt <= Date.now() ? null : ticket;
  }

  /** Puts a ticket back for the rest of its time: something was asked for, and is being typed. */
  async returnTicket(name: string, ticket: Ticket): Promise<void> {
    const left = Math.floor((ticket.expiresAt - Date.now()) / 1000);
    if (left < 1) return;
    await this.redis.client.set(ticketKey(name), JSON.stringify(ticket), 'EX', left);
  }
}

const flowKey = (state: string): string => `auth:external:flow:${digestOf(state)}`;
const ticketKey = (name: string): string => `auth:external:ticket:${digestOf(name)}`;
const read = <T>(raw: string | null): T | null => (raw === null ? null : (JSON.parse(raw) as T));
