import { ConfigService } from '@nestjs/config';

const MIN_LENGTH = 32;

// Values that have been published in this repo, so anyone could sign with them.
const PUBLISHED_SECRETS = [
  'your-super-secret-jwt-key-min-32-chars',
  'dev-secret-change-in-production',
];

/** Returns JWT_SECRET, or throws so the app never starts with a guessable one. */
export function getJwtSecret(config: ConfigService): string {
  const secret = config.get<string>('JWT_SECRET')?.trim() ?? '';

  if (secret.length < MIN_LENGTH || PUBLISHED_SECRETS.includes(secret)) {
    throw new Error(
      `JWT_SECRET must be set to a private value of at least ${MIN_LENGTH} characters. Generate one with: openssl rand -hex 32`,
    );
  }

  return secret;
}
