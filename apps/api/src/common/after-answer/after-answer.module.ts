import { Global, Module } from '@nestjs/common';
import { AfterAnswer } from './after-answer.service';

@Global()
@Module({ providers: [AfterAnswer], exports: [AfterAnswer] })
export class AfterAnswerModule {}
