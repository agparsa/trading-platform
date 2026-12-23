import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseEnumPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  EXTERNAL_PROVIDERS,
  type ExternalProvider,
  type ExternalProvidersResponse,
  type ExternalSignInResponse,
  type ExternalStartResponse,
  type SignInMethodsResponse,
} from '@tp/shared-types';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SelfService } from '../../common/decorators/self-service.decorator';
import { RequestWithContext } from '../../common/request-context';
import { corsOrigins, RATE_LIMIT_WINDOW_MS, rateLimits, type Env } from '../../config/env.schema';
import { contextOf, refreshCookieOptions, signInAnswer } from '../sign-in-answer';
import {
  ExternalCallbackDto,
  ExternalCompleteDto,
  ExternalConnectDto,
  ExternalConnectStartDto,
  ExternalStartDto,
} from './dto/external.dto';
import { ExternalAuthService } from './external-auth.service';

/** As `ParseEnumPipe` takes it. */
const PROVIDERS = Object.fromEntries(EXTERNAL_PROVIDERS.map((id) => [id, id])) as Record<
  ExternalProvider,
  ExternalProvider
>;
/**
 * Signing in with Google, Apple or Facebook. See `ExternalAuthService` for the
 * whole route.
 *
 * Beginning one and coming back from it may be done six times as often as a
 * password may be tried: one sign-in is both of them and a completion, an office
 * behind one address signs in together in the morning, and none of it is
 * something a person could guess at.
 */
@ApiTags('auth')
@Controller('auth/external')
export class ExternalAuthController {
  constructor(
    private readonly external: ExternalAuthService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  @Public()
  @Get('providers')
  @ApiOperation({ summary: 'The identity providers this deployment offers for signing in' })
  providers(): ExternalProvidersResponse {
    return { providers: this.external.available() };
  }

  @Public()
  @Throttle({ default: { limit: rateLimits.login * 6, ttl: RATE_LIMIT_WINDOW_MS } })
  @Post('start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Begin a sign-in with a provider; answers with where to send the person',
  })
  async start(
    @Body() body: ExternalStartDto,
    @Req() request: RequestWithContext,
  ): Promise<ExternalStartResponse> {
    return this.external.start({ ...body, origin: this.originOf(request) });
  }

  /**
   * Where Google and Facebook send somebody back, and only they.
   *
   * Answered with a redirect whatever happened: a person is looking at this
   * page. It sets no cookie and signs nobody in — it leaves a ticket for the
   * client that began the sign-in to collect.
   */
  @Public()
  @Throttle({ default: { limit: rateLimits.login * 6, ttl: RATE_LIMIT_WINDOW_MS } })
  @Get(':provider/callback')
  @ApiOperation({ summary: 'Where a provider returns the person; answers with a redirect' })
  async returned(
    @Param('provider', new ParseEnumPipe(PROVIDERS)) provider: ExternalProvider,
    @Query() query: ExternalCallbackDto,
    @Res() response: Response,
  ): Promise<void> {
    await this.sendBack(provider, query, response);
  }

  /** The same for Apple, which posts a form when it was asked for a name or an address. */
  @Public()
  @Throttle({ default: { limit: rateLimits.login * 6, ttl: RATE_LIMIT_WINDOW_MS } })
  @Post(':provider/callback')
  @ApiOperation({ summary: 'Where Apple returns the person, as a posted form' })
  async posted(
    @Param('provider', new ParseEnumPipe(PROVIDERS)) provider: ExternalProvider,
    @Body() body: ExternalCallbackDto,
    @Res() response: Response,
  ): Promise<void> {
    await this.sendBack(provider, body, response);
  }

  @Public()
  @Throttle({ default: { limit: rateLimits.login, ttl: RATE_LIMIT_WINDOW_MS } })
  @Post('complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Collect a finished provider sign-in; answers as a sign-in does, or says what is missing',
  })
  async complete(
    @Body() body: ExternalCompleteDto,
    @Req() request: RequestWithContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ExternalSignInResponse> {
    const result = await this.external.complete(body, {
      ...contextOf(request),
      installationId: body.installationId ?? null,
    });
    if (result.kind === 'needs') return { needs: result.needs, provider: result.provider };
    return signInAnswer(result, {
      request,
      response,
      body,
      cookie: refreshCookieOptions(this.config),
    });
  }

  @SelfService()
  @Get()
  @ApiOperation({ summary: 'Every way into the signed-in person’s account' })
  async methods(@CurrentUser() user: AuthenticatedUser): Promise<SignInMethodsResponse> {
    return this.external.methods(user.id);
  }

  @SelfService()
  @Throttle({ default: { limit: rateLimits.login, ttl: RATE_LIMIT_WINDOW_MS } })
  @Post('connect/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Begin connecting a provider; needs the password, or a sign-in made in the last minutes',
  })
  async startConnecting(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ExternalConnectStartDto,
    @Req() request: RequestWithContext,
  ): Promise<ExternalStartResponse> {
    const { password, ...asked } = body;
    return this.external.startConnecting(
      user,
      { ...asked, origin: this.originOf(request) },
      password,
    );
  }

  @SelfService()
  @Throttle({ default: { limit: rateLimits.login, ttl: RATE_LIMIT_WINDOW_MS } })
  @Post('connect')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Finish connecting a provider to the signed-in person’s account' })
  async connect(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ExternalConnectDto,
    @Req() request: RequestWithContext,
  ): Promise<SignInMethodsResponse> {
    return this.external.connect(user.id, body, contextOf(request));
  }

  @SelfService()
  @Delete(':provider')
  @ApiOperation({ summary: 'Disconnect a provider, unless it is the only way in' })
  async disconnect(
    @CurrentUser() user: AuthenticatedUser,
    @Param('provider', new ParseEnumPipe(PROVIDERS)) provider: ExternalProvider,
    @Req() request: RequestWithContext,
  ): Promise<SignInMethodsResponse> {
    return this.external.disconnect(user.id, provider, contextOf(request));
  }

  private async sendBack(
    provider: ExternalProvider,
    given: ExternalCallbackDto,
    response: Response,
  ): Promise<void> {
    const address = await this.external.callback(provider, {
      state: given.state ?? null,
      code: given.code ?? null,
      error: given.error ?? null,
      user: given.user ?? null,
    });
    // 303, not 302: after Apple's POST a browser must come back with a GET.
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(HttpStatus.SEE_OTHER, address);
  }

  /**
   * The page that asked, if it is one this platform serves — where it will be
   * sent back to. Anything else is not an address to send a ticket to, and the
   * platform's own is used.
   */
  private originOf(request: RequestWithContext): string | null {
    const origin = request.header('origin');
    if (origin === undefined || origin === '') return null;
    return corsOrigins(this.config.get('CORS_ORIGINS', { infer: true })).includes(origin)
      ? origin
      : null;
  }
}
