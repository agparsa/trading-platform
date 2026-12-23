import { createZodDto } from 'nestjs-zod';
import { EXTERNAL_PROVIDERS } from '@tp/shared-types';
import { z } from 'zod';

/** SHA-256 in base64url: 43 characters, always. */
const digest = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'must be a base64url SHA-256');
/** The 32 random bytes a digest was made from, or as many as a client likes above that. */
const secret = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/);
const ticketName = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** Where the person is to come back to: a page of the web terminal, or the app. */
const client = z.enum(['web', 'app']);

export const externalStartSchema = z
  .object({ provider: z.enum(EXTERNAL_PROVIDERS), client, challenge: digest })
  .strict();

export const externalConnectStartSchema = z
  .object({
    provider: z.enum(EXTERNAL_PROVIDERS),
    client,
    challenge: digest,
    /** Asked for when the session is not a fresh one; see `SessionsService.assertRecent`. */
    password: z.string().min(1).max(256).optional(),
  })
  .strict();

export const externalCompleteSchema = z
  .object({
    ticket: ticketName,
    verifier: secret,
    /** Which installation is signing in, as on the password form. */
    installationId: z.string().min(8).max(200).nullish(),
    /** Given when the answer to a first attempt was that the provider had no address. */
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    /** Given when the platform registers by invitation, or to arrive in a role. */
    inviteCode: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const externalConnectSchema = z.object({ ticket: ticketName, verifier: secret }).strict();

/**
 * What a provider sends somebody back with. Not strict: Google adds the scopes
 * and the account's position, Facebook its own reasons, and a new parameter
 * next year must not be the day nobody can sign in. What is not named here is
 * dropped.
 */
export const externalCallbackSchema = z.object({
  state: z.string().max(512).optional(),
  code: z.string().max(4096).optional(),
  error: z.string().max(200).optional(),
  /** Apple's, posted once in a person's life here: their name, as JSON. */
  user: z.string().max(4096).optional(),
});

export class ExternalStartDto extends createZodDto(externalStartSchema) {}
export class ExternalConnectStartDto extends createZodDto(externalConnectStartSchema) {}
export class ExternalCompleteDto extends createZodDto(externalCompleteSchema) {}
export class ExternalConnectDto extends createZodDto(externalConnectSchema) {}
export class ExternalCallbackDto extends createZodDto(externalCallbackSchema) {}
