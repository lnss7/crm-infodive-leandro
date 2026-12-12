import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Role } from '../../src/contracts/auth';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { PERMISSION_MATRIX, canAccessPermission, roleAllowsPermission } from '../../src/domain/permission-matrix';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('FR-3 parity with actual PostgreSQL policies and identity function', () => {
    const database = useFoundationDatabase();
    const organizationId = randomUUID();
    let ops: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    const actors = new Map<Role, Actor>();

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        await ops.query(`INSERT INTO public.organizations (id, name, slug) VALUES ($1, 'Synthetic parity', $2)`, [organizationId, organizationId]);
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        for (const role of Object.keys(PERMISSION_MATRIX) as Role[]) {
            const id = randomUUID();
            const email = `parity-${id}@example.invalid`;
            await ops.query(`INSERT INTO public.profiles (id, organization_id, name, email, role)
                VALUES ($1, $2, 'Synthetic actor', $3, $4)`, [id, organizationId, email, role]);
            const actor = await app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
            expect(actor.role).toBe(role);
            expect(actor.userId).toBe(id);
            actors.set(role, actor);
        }
    });

    it.each(['admin', 'vendedor', 'operacoes'] as const)('matches %s against profile write, audit read and file deletion policies', async (role) => {
        const actor = actors.get(role)!;
        const target = randomUUID();
        await ops.query(`INSERT INTO public.profiles (id, organization_id, name, email, role)
            VALUES ($1, $2, 'Synthetic target', $3, 'vendedor')`, [target, organizationId, `target-${target}@example.invalid`]);
        const update = await app.withActor(actor, (tx) => tx.execute(sql`UPDATE public.profiles
            SET name = 'Updated synthetic target' WHERE id = ${target}::uuid RETURNING id`));
        expect(update.rows.length > 0).toBe(roleAllowsPermission(role, 'settings:manage_users'));

        const insert = () => app.withActor(actor, (tx) => tx.execute(sql`INSERT INTO public.profiles
            (organization_id, name, email, role) VALUES (${organizationId}::uuid, 'Inserted synthetic', ${`new-${randomUUID()}@example.invalid`}, 'vendedor') RETURNING id`));
        if (roleAllowsPermission(role, 'settings:manage_users')) expect((await insert()).rows).toHaveLength(1);
        else await expect(insert()).rejects.toMatchObject({ cause: { code: '42501' } });

        const audit = await app.withActor(actor, (tx) => tx.execute(sql`SELECT id FROM public.audit_events`));
        expect(audit.rows.length > 0).toBe(roleAllowsPermission(role, 'audit:view'));

        const fileId = randomUUID();
        const entityId = randomUUID();
        await ops.query(`INSERT INTO public.stored_files
            (id, organization_id, uploaded_by, entity_type, entity_id, file_name, object_key, content_type, size_bytes)
            VALUES ($1, $2, $3, 'deal', $4, 'synthetic.pdf', $5, 'application/pdf', 10)`,
        [fileId, organizationId, actor.userId, entityId, `${organizationId}/deal/${entityId}/${fileId}-synthetic.pdf`]);
        const remove = () => app.withActor(actor, (tx) => tx.execute(sql`UPDATE public.stored_files SET
            status = 'deleted', deleted_at = now(), deleted_by = ${actor.userId}::uuid
            WHERE id = ${fileId}::uuid RETURNING id`));
        if (roleAllowsPermission(role, 'files:delete')) expect((await remove()).rows).toHaveLength(1);
        else await expect(remove()).rejects.toMatchObject({ cause: { code: '42501' } });
    });

    it.each(['admin', 'vendedor', 'operacoes'] as const)('matches %s against leads read, insert, own-scope update and unlinked delete policies (Story 5.4)', async (role) => {
        const actor = actors.get(role)!;
        const otherOwner = actors.get(role === 'vendedor' ? 'admin' : 'vendedor')!;
        const ownLeadId = randomUUID();
        const otherLeadId = randomUUID();
        const convertedLeadId = randomUUID();

        await ops.query(
            `INSERT INTO public.leads (id, organization_id, owner_id, company, contact_name, email, status)
             VALUES ($1, $4, $5, 'Own Lead', 'Own Contact', $6, 'Novo'),
                    ($2, $4, $7, 'Other Lead', 'Other Contact', $8, 'Novo'),
                    ($3, $4, $5, 'Converted Lead', 'Converted Contact', $9, 'Convertido')`,
            [
                ownLeadId, otherLeadId, convertedLeadId, organizationId,
                actor.userId, `own-${ownLeadId}@example.invalid`,
                otherOwner.userId, `other-${otherLeadId}@example.invalid`,
                `conv-${convertedLeadId}@example.invalid`,
            ],
        );

        const visible = await app.withActor(actor, (tx) => tx.execute(sql`
            SELECT id FROM public.leads WHERE id IN (${ownLeadId}::uuid, ${otherLeadId}::uuid)
        `));
        const visibleIds = new Set(visible.rows.map((row) => row.id as string));
        expect(visibleIds.has(ownLeadId)).toBe(canAccessPermission(actor, 'leads:read', { organizationId, ownerId: actor.userId }));
        expect(visibleIds.has(otherLeadId)).toBe(canAccessPermission(actor, 'leads:read', { organizationId, ownerId: otherOwner.userId }));

        const insertOwn = () => app.withActor(actor, (tx) => tx.execute(sql`
            INSERT INTO public.leads (organization_id, owner_id, company, contact_name, email)
            VALUES (${organizationId}::uuid, ${actor.userId}::uuid, 'Inserted', 'Contact', ${`ins-${randomUUID()}@example.invalid`})
            RETURNING id
        `));
        if (canAccessPermission(actor, 'leads:create', { organizationId, ownerId: actor.userId })) {
            expect((await insertOwn()).rows).toHaveLength(1);
        } else {
            await expect(insertOwn()).rejects.toMatchObject({ cause: { code: '42501' } });
        }

        const updateOwn = await app.withActor(actor, (tx) => tx.execute(sql`
            UPDATE public.leads SET status = 'Qualificado' WHERE id = ${ownLeadId}::uuid RETURNING id
        `));
        expect(updateOwn.rows.length > 0).toBe(canAccessPermission(actor, 'leads:edit', { organizationId, ownerId: actor.userId }));

        const updateOther = await app.withActor(actor, (tx) => tx.execute(sql`
            UPDATE public.leads SET status = 'Qualificado' WHERE id = ${otherLeadId}::uuid RETURNING id
        `));
        expect(updateOther.rows.length > 0).toBe(canAccessPermission(actor, 'leads:edit', { organizationId, ownerId: otherOwner.userId }));

        const deleteUnlinked = await app.withActor(actor, (tx) => tx.execute(sql`
            DELETE FROM public.leads WHERE id = ${ownLeadId}::uuid RETURNING id
        `));
        expect(deleteUnlinked.rows.length > 0).toBe(canAccessPermission(actor, 'leads:delete', { organizationId, hasLinks: false }));

        const deleteConverted = await app.withActor(actor, (tx) => tx.execute(sql`
            DELETE FROM public.leads WHERE id = ${convertedLeadId}::uuid RETURNING id
        `));
        expect(deleteConverted.rows.length > 0).toBe(canAccessPermission(actor, 'leads:delete', { organizationId, hasLinks: true }));
    });

    it.each(['manager', 'support', 'sales'])('rejects retired role %s in the actual database and domain', async (role) => {
        await expect(ops.query(`INSERT INTO public.profiles (organization_id, name, email, role)
            VALUES ($1, 'Synthetic invalid', $2, $3)`, [organizationId, `${randomUUID()}@example.invalid`, role]))
            .rejects.toMatchObject({ code: '23514' });
        expect(roleAllowsPermission(role, 'settings:manage_users')).toBe(false);
    });

    it('rejects a previously resolved actor after its database role changes', async () => {
        const actor = actors.get('admin')!;
        await ops.query(`UPDATE public.profiles SET role = 'vendedor' WHERE id = $1`, [actor.userId]);
        await expect(app.withActor(actor, async () => true)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN', status: 403 });
    });
});
