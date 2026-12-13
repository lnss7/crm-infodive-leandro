'use client';

import React, { createContext, useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Profile, AuthContextType, Permission } from '@crm/back/contracts/auth';
import { usePathname, useRouter } from 'next/navigation';
import { isPublicRoute } from '@crm/back/contracts/public-routes';

export const AuthContext = createContext<AuthContextType>({
    user: null,
    profile: null,
    loading: true,
    isAdmin: false,
    permissions: [],
    signOut: async () => { },
});

function navigateToLogoutTarget(redirectTo: string | undefined, routerPush: (href: string) => void): void {
    if (redirectTo && /^https?:\/\//i.test(redirectTo)) {
        window.location.assign(redirectTo);
        return;
    }
    routerPush(redirectTo || '/login');
}

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
    const [user, setUser] = useState<{ id: string; email?: string } | null>(null);
    const [profile, setProfile] = useState<Profile | null>(null);
    const [permissions, setPermissions] = useState<readonly Permission[]>([]);
    const [loading, setLoading] = useState(true);
    const router = useRouter();
    const routerRef = useRef(router);
    useEffect(() => {
        routerRef.current = router;
    }, [router]);
    const pathname = usePathname();

    const fetchSession = useCallback(async () => {
        try {
            const res = await fetch('/api/auth/me');
            if (res.ok) {
                const data = await res.json();
                if (data.isLoggedIn && data.userId) {
                    setUser({ id: data.userId });
                    setProfile(data.profile || null);
                    setPermissions(Array.isArray(data.permissions) ? data.permissions : []);
                    return;
                }
            }
            setUser(null);
            setProfile(null);
            setPermissions([]);
            if (res.status === 401) {
                routerRef.current.replace('/login');
            }
        } catch {
            setUser(null);
            setProfile(null);
            setPermissions([]);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (isPublicRoute(pathname)) {
            setUser(null);
            setProfile(null);
            setPermissions([]);
            setLoading(false);
            return;
        }

        setLoading(true);
        fetchSession();
    }, [fetchSession, pathname]);

    const signOut = useCallback(async () => {
        let redirectTo: string | undefined;
        try {
            const res = await fetch('/api/auth/logout', { method: 'POST' });
            const payload = (await res.json().catch(() => null)) as { redirectTo?: unknown } | null;
            if (payload && typeof payload.redirectTo === 'string' && payload.redirectTo.length > 0) {
                redirectTo = payload.redirectTo;
            }
        } finally {
            setProfile(null);
            setPermissions([]);
            setUser(null);
            navigateToLogoutTarget(redirectTo, routerRef.current.push);
        }
    }, []);

    const value = useMemo<AuthContextType>(() => ({
        user,
        profile,
        permissions,
        loading,
        isAdmin: profile?.role === 'admin',
        signOut,
    }), [user, profile, permissions, loading, signOut]);

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
