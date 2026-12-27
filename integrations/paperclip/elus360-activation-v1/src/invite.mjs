const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export class InviteError extends Error {
  constructor(code, message, { status = null, ambiguous = false } = {}) {
    super(message);
    this.name = 'InviteError';
    this.code = code;
    this.status = status;
    this.ambiguous = ambiguous;
  }
}

export function normalizeInviteEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 320 || !EMAIL_RE.test(email)) return null;
  return email;
}

export function createSupabaseInviteClient({
  authUrl,
  secretKey,
  redirectTo = 'https://app.wandora.com.br/accept-invite',
  fetchImpl = globalThis.fetch,
  timeoutMs = 15_000,
}) {
  if (typeof authUrl !== 'string' || !authUrl.trim()) throw new Error('Supabase auth URL is required.');
  let base;
  try { base = new URL(authUrl); } catch { throw new Error('Supabase auth URL is invalid.'); }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') throw new Error('Supabase auth URL must use HTTP or HTTPS.');
  if (typeof secretKey !== 'string' || secretKey.trim().length < 16) throw new Error('Supabase secret key is required.');
  let redirect;
  try { redirect = new URL(redirectTo); } catch { throw new Error('Invite redirect URL is invalid.'); }
  if (redirect.protocol !== 'https:') throw new Error('Invite redirect URL must use HTTPS.');
  if (redirect.pathname !== '/accept-invite') throw new Error('Invite redirect URL must target /accept-invite.');
  if (redirect.search || redirect.hash) throw new Error('Invite redirect URL must not include query or fragment.');

  const endpoint = `${base.toString().replace(/\/+$/, '')}/auth/v1/invite?redirect_to=${encodeURIComponent(redirect.toString())}`;
  const key = secretKey.trim();

  return {
    async invite({ email }) {
      const normalized = normalizeInviteEmail(email);
      if (!normalized) throw new InviteError('invite-invalid-email', 'E-mail de convite inválido.', { status: 422 });
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            apikey: key,
            authorization: `Bearer ${key}`,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({ email: normalized }),
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new InviteError('invite-ambiguous', 'Não foi possível confirmar o envio do convite.', { ambiguous: true });
      }
      let payload = null;
      try { payload = await response.json(); } catch { payload = null; }
      if (response.status === 200 || response.status === 201 || response.status === 202) {
        const userId = typeof payload?.id === 'string'
          ? payload.id
          : typeof payload?.user?.id === 'string' ? payload.user.id : null;
        return {
          status: 'sent',
          httpStatus: response.status,
          userId,
          invitedAt: typeof payload?.invited_at === 'string'
            ? payload.invited_at
            : typeof payload?.user?.invited_at === 'string' ? payload.user.invited_at : null,
        };
      }
      const errorCode = typeof payload?.error_code === 'string'
        ? payload.error_code
        : typeof payload?.code === 'string' ? payload.code : null;
      if (response.status === 401 || response.status === 403) {
        throw new InviteError('invite-unauthorized', 'Supabase Auth recusou a credencial de convite.', { status: response.status });
      }
      if (response.status === 409) {
        throw new InviteError('invite-user-exists', 'Já existe usuário confirmado para este e-mail.', { status: response.status });
      }
      if (response.status === 429) {
        throw new InviteError('invite-rate-limited', 'Supabase Auth limitou temporariamente os convites.', { status: response.status });
      }
      throw new InviteError(
        errorCode ? `invite-${errorCode}`.slice(0, 80) : `invite-http-${response.status}`,
        'Supabase Auth recusou o convite.',
        { status: response.status },
      );
    },
  };
}
