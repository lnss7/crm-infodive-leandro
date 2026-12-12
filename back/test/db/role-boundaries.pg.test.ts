import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { pgDsn, useFoundationDatabase } from './pg-harness';

/** Tables holding commercial records: no write may happen without a resolved Actor. */
const COMMERCIAL_TABLES = [
    'accounts', 'account_branches', 'account_documents', 'activities', 'activity_reminders', 'campaigns',
    'commission_payments', 'commission_rules', 'contacts', 'cost_price_lists', 'cost_price_list_items', 'deals',
    'delivery_checklists', 'leads', 'opportunity_items', 'planning_scenarios', 'products', 'proposals',
    'proposal_versions', 'sales_orders', 'sales_order_items', 'sales_order_installments', 'seller_goals',
    'stored_files',
] as const;

describe.skipIf(!pgDsn)('database role boundaries (Story 11.1)', () => {
    const database = useFoundationDatabase();

    it('leaves crm_public without schema usage and without any function to execute', async () => {
        const pool = database.rolePool('crm_migrator', 1);
        try {
            const schemas = await pool.query<{ nspname: string }>(`
                SELECT nspname FROM pg_namespace
                WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
                  AND has_schema_privilege('crm_public', oid, 'USAGE')
            `);
            expect(schemas.rows).toEqual([]);

            const functions = await pool.query<{ signature: string }>(`
                SELECT p.oid::regprocedure::text AS signature
                FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
                  AND has_function_privilege('crm_public', p.oid, 'EXECUTE')
            `);
            expect(functions.rows).toEqual([]);
        } finally {
            await pool.end();
        }
    });

    it('rejects a crm_app insert into every commercial table without the Actor', async () => {
        const ops = database.rolePool('crm_ops', 1);
        const app = database.rolePool('crm_app', 1);
        const organizationId = randomUUID();
        try {
            await ops.query('INSERT INTO public.organizations (id, name, slug) VALUES ($1, $2, $3)',
                [organizationId, 'Synthetic Org', `org-${organizationId.slice(0, 8)}`]);
            const client = await app.connect();
            try {
                for (const table of COMMERCIAL_TABLES) {
                    // Organization context alone is not an Actor: the user is missing.
                    await client.query('BEGIN');
                    await client.query(`SELECT set_config('app.organization_id', $1, true)`, [organizationId]);
                    await expect(
                        client.query(`INSERT INTO public.${table} (organization_id) VALUES ($1)`, [organizationId]),
                        table,
                    ).rejects.toMatchObject({ code: '42501' });
                    await client.query('ROLLBACK');
                }
            } finally {
                client.release();
            }
        } finally {
            await Promise.all([ops.end(), app.end()]);
        }
    });
});
