// @ts-check
/**
 * `npm run dev:link` — prints links that open the Mini App in an ordinary browser,
 * already signed in, without Telegram. Local development only.
 *
 *   npm run dev:link                 all preset users
 *   npm run dev:link -- --as buyer   one of: admin, seller, seller2, buyer
 *   npm run dev:link -- --id 42 --name "Test User" --lang ru
 *   npm run dev:link -- --as buyer --theme dark
 *
 * The link carries launch data in the URL fragment, the way Telegram passes it,
 * so the app goes through its real sign-in: the API verifies the signature.
 */
import { parseArgs } from 'node:util';
import { DEV_USERS, loadDevEnv, signLaunchData } from './dev-env.mjs';

const { values } = parseArgs({
  options: {
    as: { type: 'string' },
    id: { type: 'string' },
    name: { type: 'string' },
    lang: { type: 'string' },
    theme: { type: 'string' },
  },
});

if (values.theme && values.theme !== 'light' && values.theme !== 'dark') {
  console.error('--theme must be "light" or "dark"');
  process.exit(1);
}

/**
 * Telegram tells a Mini App which theme the client uses through these colours;
 * the app's light/dark choice follows `bg_color`. Values are Telegram's own defaults.
 */
const THEME_PARAMS = {
  light: {
    bg_color: '#ffffff',
    secondary_bg_color: '#f1f1f1',
    text_color: '#000000',
    hint_color: '#999999',
    link_color: '#2481cc',
    button_color: '#2481cc',
    button_text_color: '#ffffff',
  },
  dark: {
    bg_color: '#212121',
    secondary_bg_color: '#181818',
    text_color: '#ffffff',
    hint_color: '#aaaaaa',
    link_color: '#8774e1',
    button_color: '#8774e1',
    button_text_color: '#ffffff',
  },
};

let env;
try {
  env = loadDevEnv();
} catch (error) {
  console.error(String(error instanceof Error ? error.message : error));
  process.exit(1);
}

/** @type {Record<string, { id: number, first_name: string, last_name?: string, username?: string, language_code?: string }>} */
const presets = { ...DEV_USERS };
if (env.adminId) {
  presets.admin = { id: env.adminId, first_name: 'Admin', username: 'corpus_admin', language_code: 'en' };
}

/** @param {{ id: number, first_name: string, language_code?: string }} user */
const linkFor = (user) => {
  const fragment = new URLSearchParams({
    tgWebAppData: signLaunchData(user, env.token),
    tgWebAppVersion: '9.1',
    tgWebAppPlatform: 'web',
  });
  if (values.theme === 'light' || values.theme === 'dark') {
    fragment.set('tgWebAppThemeParams', JSON.stringify(THEME_PARAMS[values.theme]));
  }
  return `${env.miniAppUrl}/#${fragment}`;
};

if (values.id) {
  const id = Number(values.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    console.error('--id must be a positive integer');
    process.exit(1);
  }
  console.log(linkFor({ id, first_name: values.name ?? `User ${id}`, language_code: values.lang ?? 'en' }));
} else if (values.as) {
  const user = presets[values.as];
  if (!user) {
    console.error(`Unknown user "${values.as}". Available: ${Object.keys(presets).join(', ')}`);
    process.exit(1);
  }
  console.log(linkFor({ ...user, language_code: values.lang ?? user.language_code }));
} else {
  for (const [name, user] of Object.entries(presets)) {
    console.log(`${name}\n  ${linkFor(user)}\n`);
  }
  console.log('Links are valid for 24 hours. Open one in a browser while `npm run dev` is running.');
}
