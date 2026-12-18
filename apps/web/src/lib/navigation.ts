/** Only same-site relative paths, so a crafted link cannot send people elsewhere after sign-in. */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string') return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  return value;
}

export const OIDC_ERRORS: Record<string, string> = {
  oidc_expired: 'The sign-in took too long or was started in another tab. Try again.',
  oidc_failed: 'Your organization’s sign-in did not complete. Try again or contact your admin.',
  oidc_no_account: 'There is no account for this sign-in. Ask your admin for an invite link.',
  oidc_invite_email: 'This invite was sent to a different email address than your organization account.',
  oidc_invite_org: 'This invite is for another organization. Ask your admin for a new invite link.',
  oidc_email_in_use: 'Another account already uses this email address. Ask your admin to link your accounts.',
  disabled: 'Your account is disabled. Contact your admin.',
  oidc_unavailable: 'Organization sign-in is not available right now. Try again later or use your password.',
};
