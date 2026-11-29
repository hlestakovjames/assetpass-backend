import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import cookieParser = require('cookie-parser');

import { AppModule } from './app.module';
import { getApplicationCorsOptions } from './auth/utils/cors-options';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  const expressInstance = app.getHttpAdapter().getInstance() as {
    set: (name: string, value: number) => void;
  };
  expressInstance.set('trust proxy', config.get<number>('TRUST_PROXY_HOPS') ?? 0);

  app.setGlobalPrefix('api/v1');

  app.use(cookieParser());

  app.enableCors(getApplicationCorsOptions(config));

  app.enableShutdownHooks();

  await app.listen(
    config.get<number>('PORT') ?? 3001,
  );
}

bootstrap();
