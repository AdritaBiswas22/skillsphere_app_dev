import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'skillsphere:is-public';

/**
 * Every endpoint requires a valid access token by default ("secure by default").
 * @Public() marks the few endpoints anyone may call, e.g. login and health.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
