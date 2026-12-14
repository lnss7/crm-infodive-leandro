import { setImmediate } from "node:timers/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Client, QueryConfig } from "pg";
import { expect, it } from "vitest";
import type { Actor, ActorTransaction } from "../src/db/actor";
import * as schema from "../src/db/schema";
import { listAccounts } from "../src/repositories/accounts-repository";
import { listLinks } from "../src/repositories/activity-repository";
import { createDashboardService } from "../src/services/DashboardService";

const actor = { role: "admin", userId: "user", organizationId: "org" } as Actor;

function setup() {
    let pending = false;
    let reads = 0;
    const client = {
        async query({ text }: QueryConfig) {
            if (!/^select\b/i.test(text)) return { rows: [] }; // Transaction control
            if (pending) throw new Error("A query is already pending on this client");
            pending = true;
            reads += 1;
            try {
                await setImmediate();
                return { rows: [] }; // Empty database
            } finally {
                pending = false;
            }
        },
    } as unknown as Client;
    const db = drizzle(client, { schema });
    const runWithActor = <T>(_actor: Actor, work: (tx: ActorTransaction) => Promise<T>) => db.transaction(work);
    return { runWithActor, service: createDashboardService({ runWithActor }), reads: () => reads };
}

it("loads commercial and operations dashboard data with sequential queries", async () => {
    const { service, reads } = setup();
    await expect(service.workspace(actor, { quarters: [] })).resolves.toMatchObject({ quarters: [] });
    expect(reads()).toBe(5);
});

it("searches opportunities and accounts with sequential queries", async () => {
    const { service, reads } = setup();
    await expect(service.searchGlobal(actor, "sintética")).resolves.toEqual({ deals: [], customers: [] });
    expect(reads()).toBe(2);
});

it("loads accounts and related records with sequential queries", async () => {
    const { runWithActor, reads } = setup();
    await expect(runWithActor(actor, listAccounts)).resolves.toEqual([]);
    expect(reads()).toBe(4);
});

it("loads activity links with sequential queries", async () => {
    const { runWithActor, reads } = setup();
    await expect(runWithActor(actor, listLinks)).resolves.toEqual([[], [], []]);
    expect(reads()).toBe(3);
});
