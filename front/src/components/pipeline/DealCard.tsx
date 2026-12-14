'use client';

import type { ReactNode } from 'react';
import { Draggable } from '@hello-pangea/dnd';
import { Calendar, Clock, GripHorizontal, ShoppingBag } from 'lucide-react';
import { motion } from 'framer-motion';
import type { OpportunityRecord } from '@crm/back/contracts/opportunity';
import { formatCurrency } from '@crm/back/contracts/format';

interface DealCardProps {
    deal: OpportunityRecord;
    index: number;
    draggable?: boolean;
    onClick?: () => void;
    actions?: ReactNode;
    /** Forecast calculated by the back; absent without Items or for a lost Opportunity. */
    commissionCents?: number;
}

export function DealCard({ deal, index, draggable = false, onClick, actions, commissionCents }: DealCardProps) {
    return (
        <Draggable draggableId={deal.id} index={index} isDragDisabled={!draggable}>
            {(provided, snapshot) => (
                <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    className="rounded-[var(--radius-panel)]"
                    style={provided.draggableProps.style}
                >
                    <div
                        className={`
                            ds-kanban-card relative group rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)] transition-[border-color,box-shadow]
                            ${snapshot.isDragging
                                ? 'z-50 border-primary/50 bg-card shadow-overlay-ui ring-2 ring-primary/40'
                                : 'hover:border-primary/30 hover:shadow-card-ui'
                            }
                        `}
                    >
                        {deal.is_stagnant && (
                            <div className="mb-1 flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-control)] bg-destructive-subtle">
                                <span className="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
                                <span className="ds-type-metadata-emphasis text-destructive-readable">Estagnada</span>
                            </div>
                        )}

                        {deal.cancelled_at && (
                            <div className="mb-1 rounded-[var(--radius-control)] bg-destructive-subtle px-2 py-0.5 ds-type-metadata-emphasis text-destructive-readable">
                                Cancelada
                            </div>
                        )}

                        <div className="relative z-10 pl-1.5">
                            {/* Dedicated drag handle prevents nested interactive descendants:
                                Space lifts/drops the card via dnd keyboard sensor, while
                                Enter on the independent action opens the form. */}
                            <div className="flex items-start justify-between gap-2">
                                <h4 className="min-w-0 flex-1 ds-type-emphasis text-foreground">
                                    {onClick ? (
                                        <button type="button" aria-label={`Editar oportunidade ${deal.title}`} onClick={onClick}
                                            className="focus-ring block w-full rounded-[var(--radius-control)] text-left break-words hover:text-primary">
                                            {deal.title}
                                        </button>
                                    ) : <span className="break-words">{deal.title}</span>}
                                </h4>
                                {draggable && (
                                    <button
                                        {...provided.dragHandleProps}
                                        type="button"
                                        aria-label={`Arrastar oportunidade ${deal.title}`}
                                        className="focus-ring shrink-0 rounded-[var(--radius-control)] p-1.5 text-muted-foreground hover:bg-surface-subtle"
                                    >
                                        <GripHorizontal className="h-3.5 w-3.5" />
                                    </button>
                                )}
                                {actions}
                            </div>

                            <div className="mt-1 flex items-start gap-1.5 ds-type-label text-muted-foreground">
                                <ShoppingBag className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                                <span className="min-w-0 break-words">{deal.company}</span>
                            </div>

                            <div className="mt-2 pt-2 border-t border-border flex flex-col gap-1.5">
                                <div className="flex items-center justify-between">
                                    <span className="ds-type-emphasis text-foreground tabular-nums">
                                        {formatCurrency(deal.value_cents / 100, { compact: true, currency: deal.currency })}
                                    </span>
                                    <div className="h-6 w-6 rounded-full flex items-center justify-center ds-type-metadata-emphasis bg-surface-subtle text-foreground" title={`Responsável: ${deal.owner_name}`}>
                                        {deal.owner_name.substring(0, 2).toUpperCase()}
                                    </div>
                                </div>

                                {commissionCents !== undefined && (
                                    <div className="flex justify-between items-center px-0.5">
                                        <span className="ds-type-metadata-emphasis text-muted-foreground">Comissão prevista</span>{' '}
                                        <span className="ds-type-label text-success-readable tabular-nums">{formatCurrency(commissionCents / 100)}</span>
                                    </div>
                                )}

                                <div className="space-y-1">
                                    <div className="flex justify-between items-center px-0.5">
                                        <span className="ds-type-metadata-emphasis text-muted-foreground">Probabilidade</span>
                                        <span className={`ds-type-label ${deal.probability > 70 ? 'text-success' : 'text-primary'}`}>
                                            {deal.probability}%
                                        </span>
                                    </div>
                                    <div className="h-1 w-full bg-muted/50 rounded-full overflow-hidden">
                                        <motion.div
                                            initial={{ width: 0 }}
                                            animate={{ width: `${deal.probability}%` }}
                                            transition={{ duration: 1, ease: 'easeOut' }}
                                            className={`h-full ${deal.probability > 70 ? 'ds-progress-success' : 'ds-progress-primary'}`}
                                        />
                                    </div>
                                </div>

                                <div className="flex justify-between items-center mt-1">
                                    {deal.days_in_stage > 0 && (
                                        <div className="flex items-center gap-1">
                                            <Clock className="h-2.5 w-2.5 text-muted-foreground" aria-hidden="true" />
                                            <span className="ds-type-label text-muted-foreground">{deal.days_in_stage}d na etapa</span>
                                        </div>
                                    )}
                                    {deal.expected_close_date && (
                                        <div className="flex items-center gap-1 ds-type-label text-muted-foreground">
                                            <Calendar className="h-2.5 w-2.5" aria-hidden="true" />
                                            <span>{new Date(deal.expected_close_date).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </Draggable>
    );
}
