import { z } from 'zod';
import { Profile } from './profile';

export type { Profile };

export type Role = 'admin' | 'vendedor' | 'operacoes';

export type Permission =
    | 'activities:monitor' | 'activities:personal_reminder'
    | `${'leads' | 'deals' | 'activities' | 'items' | 'proposals' | 'clients' | 'contacts' | 'orders' | 'invoices' | 'installments' | 'delivery' | 'goals' | 'campaigns' | 'planning' | 'commission_rules' | 'products' | 'costs'}:${'read' | 'create' | 'edit' | 'delete'}`
    | 'deals:close'
    | 'clients:edit_billing'
    | 'clients:import'
    | 'clients:transfer'
    | 'clients:delete_document'
    | 'commissions:read'
    | 'commissions:pay'
    | 'dashboard:read'
    | 'reports:export'
    | 'mail:read'
    | 'files:delete'
    | 'leads:view_all'
    | 'deals:view_all'
    | 'deals:change_owner'
    | 'clients:view_all'
    | 'settings:manage_users'
    | 'settings:configure_pipeline'
    | 'settings:manage_organization'
    | 'audit:view'
    | 'goals:manage'
    | 'documents:write';

export interface AuthContextType {
    user: { id: string; email?: string } | null;
    profile: Profile | null;
    permissions: readonly Permission[];
    loading: boolean;
    isAdmin: boolean;
    signOut: () => Promise<void>;
}

export const MICROSOFT_SIGN_IN_PATH = '/api/auth/sign-in/social';
export const MICROSOFT_CALLBACK_PATH = '/api/auth/callback/microsoft';

export const BETTER_AUTH_SESSION_COOKIE_NAMES = [
    '__Secure-better-auth.session_token',
    'better-auth.session_token',
] as const;

export const LEGACY_AUTH_AND_MAIL_COOKIE_NAMES = [
    'crm_access_token',
    'crm_iron_session',
    'crm_provider_token',
    'crm_refresh_token',
    'crm_mail_binding',
    'crm_mail_intent',
    'crm_mail_connection',
] as const;

/** Only relative app paths (never protocol-relative, backslash-prefixed, or external URLs) are accepted. */
const safeRelativePathSchema = z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine(
        (value) => value.startsWith('/') && !value.startsWith('//') && !value.includes('\\'),
        'Caminho de redirecionamento inválido.',
    );

export const microsoftSocialSignInSchema = z.strictObject({
    provider: z.literal('microsoft'),
    callbackURL: safeRelativePathSchema.optional(),
    errorCallbackURL: safeRelativePathSchema.optional(),
    disableRedirect: z.boolean().optional(),
});

export type MicrosoftSocialSignInInput = z.infer<typeof microsoftSocialSignInSchema>;

export const MICROSOFT_AUTH_ERRORS = {
    tenant_mismatch: 'Acesso recusado: apenas contas Microsoft do tenant da Infodive podem entrar.',
    tenant_missing: 'Acesso recusado: não foi possível confirmar o tenant da sua conta Microsoft.',
    oid_missing: 'Acesso recusado: a conta Microsoft não forneceu um identificador válido.',
    profile_inactive: 'Sua conta Microsoft não possui perfil ativo no CRM. Procure um Admin.',
    rate_limited: 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.',
    unable_to_get_user_info: 'Não foi possível validar sua conta Microsoft. Tente novamente ou procure um Admin.',
    access_denied: 'Login cancelado ou recusado pela Microsoft.',
    default: 'Não foi possível concluir o login com a Microsoft. Tente novamente.',
} as const;

export type MicrosoftAuthErrorCode = keyof typeof MICROSOFT_AUTH_ERRORS;

export function getMicrosoftAuthErrorMessage(code: string | null | undefined): string | null {
    if (!code) return null;
    const normalized = code.trim().toLowerCase();
    if (!normalized) return null;
    if (Object.hasOwn(MICROSOFT_AUTH_ERRORS, normalized)) {
        return MICROSOFT_AUTH_ERRORS[normalized as MicrosoftAuthErrorCode];
    }
    return MICROSOFT_AUTH_ERRORS.default;
}
