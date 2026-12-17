import { FreehandConnection, json } from './freehand';

type Service = Account['id'];
interface LoginResponse {
  signin: { url?: string; done?: boolean; code?: string; error?: string; service?: string };
}

export function verifiedLoginUrl(service: Service, raw: string) {
  const url = new URL(raw);
  const valid = service === 'chatgpt'
    ? url.origin === 'https://auth.openai.com' && url.pathname === '/api/accounts/authorize'
    : url.origin === 'https://github.com' && url.pathname === '/login/device';
  if (!valid || url.username || url.password) throw new Error('Unexpected sign-in address from Freehand.');
  return url.href;
}

export async function login(connection: FreehandConnection, service: Service, start: boolean,
  open: (url: string) => PromiseLike<boolean>): Promise<LoginProgress> {
  const { signin } = start ? await json<LoginResponse>(connection, '/api/login', { service }, 30000)
    : await json<LoginResponse>(connection, '/api/settings');
  if ((signin.service || 'chatgpt') !== service) throw new Error('Another sign-in has started.');
  if (signin.error) throw new Error('Sign-in failed. Check Freehand in WSL and try again.');
  if (signin.done) return { done: true, opened: false };
  const opened = signin.url ? await open(verifiedLoginUrl(service, signin.url)) : false;
  return { done: false, opened, code: service === 'copilot' ? signin.code : undefined };
}
