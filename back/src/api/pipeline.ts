import { importOpportunityItemsArgsSchema, type QuoteItemImport } from '../contracts/quote-item-import';
import { listOpportunityItemsArgsSchema, mutateOpportunityItemsArgsSchema, type OpportunityItemMutation } from '../contracts/opportunity-item';
import { createDomainRpcHandler, declareRpcOperation } from './rpc-handler';
import { requireRequestActor } from '../lib/request-actor';
import { withActor, type Actor, type ActorTransaction } from '../db/actor';
import { CrmApiError } from '../contracts/api-rpc';
import { roleAllowsPermission } from '../domain/permission-matrix';
import { cancelOpportunityArgsSchema, type CancelOpportunityInput, cloneOpportunityArgsSchema, createOpportunityArgsSchema, deleteOpportunityArgsSchema, listOpportunitiesArgsSchema, loseOpportunityArgsSchema, opportunityStagesArgsSchema, updateOpportunityArgsSchema, winOpportunityArgsSchema, requestClosingEvidenceUploadArgsSchema, confirmClosingEvidenceUploadArgsSchema } from '../contracts/opportunity';
import type { ClosingEvidenceUploadInput, CreateOpportunityInput, UpdateOpportunityInput } from '../contracts/opportunity';
import { createOpportunitiesService } from '../services/OpportunitiesService';
import { createClosingEvidenceService } from '../services/ClosingEvidenceService';
import { createOpportunityDocumentsService } from '../services/OpportunityDocumentsService';
import {
    confirmOpportunityDocumentUploadArgsSchema, listOpportunityDocumentsArgsSchema, opportunityDocumentFileArgsSchema,
    requestOpportunityDocumentUploadArgsSchema, type OpportunityDocumentUploadInput,
} from '../contracts/opportunity-document';
export function createPipelineApi(deps: { requestActor?: () => Promise<Actor>; service?: ReturnType<typeof createOpportunitiesService>; evidence?: ReturnType<typeof createClosingEvidenceService>; documents?: ReturnType<typeof createOpportunityDocumentsService>; runWithActor?: typeof withActor } = {}) {
    const requestActor = deps.requestActor ?? requireRequestActor;
    const service = deps.service ?? createOpportunitiesService();
    const evidence = deps.evidence ?? createClosingEvidenceService();
    const documents = deps.documents ?? createOpportunityDocumentsService();
    return createDomainRpcHandler('pipeline', {
    getOpportunities: declareRpcOperation({ kind: 'read', schema: listOpportunitiesArgsSchema,
        handler: async (input) => service.list(await requestActor(), input) }),
    getOpportunityStages: declareRpcOperation({ kind: 'read', schema: opportunityStagesArgsSchema,
        handler: async () => service.stages(await requestActor()) }),
    createOpportunity: declareRpcOperation({ kind: 'write', schema: createOpportunityArgsSchema,
        handler: async (input: CreateOpportunityInput) => service.create(await requestActor(), input) }),
    cloneOpportunity: declareRpcOperation({ kind: 'write', schema: cloneOpportunityArgsSchema,
        handler: async (id: string) => service.clone(await requestActor(), id) }),
    updateOpportunity: declareRpcOperation({ kind: 'write', schema: updateOpportunityArgsSchema,
        handler: async (id: string, input: UpdateOpportunityInput) => service.update(await requestActor(), id, input) }),
    loseOpportunity: declareRpcOperation({ kind: 'write', schema: loseOpportunityArgsSchema,
        idempotency: { authorize: async () => {
            const actor = await requestActor();
            if (!roleAllowsPermission(actor.role, 'deals:close')) throw new CrmApiError('CRM_FORBIDDEN');
            return actor;
        } },
        handler: async (tx: ActorTransaction, id: string, input: unknown) => service.lose(await requestActor(), tx, id, input) }),
    winOpportunity: declareRpcOperation({ kind: 'write', schema: winOpportunityArgsSchema,
        idempotency: { authorize: async () => {
            const actor = await requestActor();
            if (!roleAllowsPermission(actor.role, 'deals:close')) throw new CrmApiError('CRM_FORBIDDEN');
            return actor;
        } },
        handler: async (tx: ActorTransaction, id: string, input: unknown) => service.win(await requestActor(), tx, id, input) }),
    cancelSale: declareRpcOperation({ kind: 'write', schema: cancelOpportunityArgsSchema,
        handler: async (id: string, input: CancelOpportunityInput) => service.cancelSale(await requestActor(), id, input) }),
    requestClosingEvidenceUpload: declareRpcOperation({ kind: 'write', schema: requestClosingEvidenceUploadArgsSchema,
        handler: async (id: string, input: ClosingEvidenceUploadInput) => evidence.requestUpload(await requestActor(), id, input) }),
    confirmClosingEvidenceUpload: declareRpcOperation({ kind: 'write', schema: confirmClosingEvidenceUploadArgsSchema,
        handler: async (id: string, fileId: string) => evidence.confirmUpload(await requestActor(), id, fileId) }),
    deleteOpportunity: declareRpcOperation({ kind: 'write', schema: deleteOpportunityArgsSchema,
        handler: async (id: string, revision: number) => service.delete(await requestActor(), id, revision) }),
    importOpportunityItems: declareRpcOperation({ kind: 'write', schema: importOpportunityItemsArgsSchema,
        handler: async (id: string, input: QuoteItemImport) => service.importItems(await requestActor(), id, input) }),
    listOpportunityItems: declareRpcOperation({ kind: 'read', schema: listOpportunityItemsArgsSchema,
        handler: async (id: string) => service.listItems(await requestActor(), id) }),
    mutateOpportunityItems: declareRpcOperation({ kind: 'write', schema: mutateOpportunityItemsArgsSchema,
        handler: async (id: string, input: OpportunityItemMutation) => service.mutateItems(await requestActor(), id, input) }),
    listOpportunityDocuments: declareRpcOperation({ kind: 'read', schema: listOpportunityDocumentsArgsSchema,
        handler: async (dealId: string) => documents.list(await requestActor(), dealId) }),
    requestOpportunityDocumentUpload: declareRpcOperation({ kind: 'write', schema: requestOpportunityDocumentUploadArgsSchema,
        handler: async (dealId: string, input: OpportunityDocumentUploadInput) => documents.requestUpload(await requestActor(), dealId, input) }),
    confirmOpportunityDocumentUpload: declareRpcOperation({ kind: 'write', schema: confirmOpportunityDocumentUploadArgsSchema,
        handler: async (dealId: string, fileId: string) => documents.confirmUpload(await requestActor(), dealId, fileId) }),
    getOpportunityDocumentDownload: declareRpcOperation({ kind: 'read', schema: opportunityDocumentFileArgsSchema,
        handler: async (fileId: string) => documents.downloadUrl(await requestActor(), fileId) }),
    deleteOpportunityDocument: declareRpcOperation({ kind: 'write', schema: opportunityDocumentFileArgsSchema,
        handler: async (fileId: string) => documents.remove(await requestActor(), fileId) }),
    }, { withActor: deps.runWithActor });
}
export const handlePipelineApi = createPipelineApi();
