'use client';

import {
    Calendar as CalendarIcon,
    CheckCircle2,
    Circle,
    FileText,
    List,
    Mail,
    Phone,
    Users,
} from 'lucide-react';
import type { Activity, ActivityType } from '@crm/back/contracts/activity';
import {
    ACTIVITY_PRIORITY_COLORS,
    ACTIVITY_PRIORITY_LABELS,
    ACTIVITY_TYPE_COLORS,
    ACTIVITY_TYPE_LABELS,
    formatActivityDueDate,
} from './activity-helpers';

interface ActivityMetadataBadgesProps {
    activity: Activity;
}

function ActivityTypeIcon({ type, className }: { type: ActivityType; className?: string }) {
    switch (type) {
        case 'meeting':
            return <Users className={className} />;
        case 'call':
            return <Phone className={className} />;
        case 'email':
            return <Mail className={className} />;
        case 'task':
            return <CheckCircle2 className={className} />;
        case 'note':
            return <FileText className={className} />;
        default:
            return <Circle className={className} />;
    }
}

export function ActivityMetadataBadges({ activity }: ActivityMetadataBadgesProps) {
    return (
        <div className="flex flex-wrap items-center gap-3">
            {/* Type Badge */}
            <span className={`px-2.5 py-1 rounded-[var(--radius-control)] border text-metadata-ui font-semibold ds-case-default tracking-normal flex items-center gap-1.5 ${ACTIVITY_TYPE_COLORS[activity.type]}`}>
                <ActivityTypeIcon type={activity.type} className="h-3 w-3" />
                {ACTIVITY_TYPE_LABELS[activity.type]}
            </span>

            {/* Priority */}
            <span className={`px-2.5 py-1 rounded-[var(--radius-control)] text-metadata-ui font-semibold ds-case-default tracking-normal ${ACTIVITY_PRIORITY_COLORS[activity.priority]}`}>
                {ACTIVITY_PRIORITY_LABELS[activity.priority]}
            </span>

            {/* Date & Time */}
            {activity.dueDate && (
                <span className="flex items-center gap-1.5 text-muted-foreground bg-card/5 px-2.5 py-1 rounded-[var(--radius-control)] border border-border/50 text-metadata-ui font-bold">
                    <CalendarIcon className="h-3.5 w-3.5" />
                    {formatActivityDueDate(activity.dueDate)}
                    {activity.dueTime && (
                        <>
                            <span className="w-1 h-1 rounded-full bg-muted" />
                            {activity.dueTime}
                        </>
                    )}
                </span>
            )}

            {/* Assignee */}
            <span className="bg-card/5 px-2.5 py-1 rounded-[var(--radius-control)] border border-border/50 text-metadata-ui font-semibold text-muted-foreground ds-case-default tracking-normal flex items-center gap-1">
                <Users className="h-3 w-3" />
                {activity.ownerName || 'Responsável não identificado'}
            </span>

            {/* Linked Deal */}
            {activity.dealTitle && (
                <span className="bg-surface-subtle px-2.5 py-1 rounded-[var(--radius-control)] border border-border text-metadata-ui font-semibold text-foreground ds-case-default tracking-normal flex items-center gap-1">
                    <List className="h-3 w-3" />
                    {activity.dealTitle}
                </span>
            )}

            {/* Linked Lead */}
            {activity.leadName && (
                <span className="bg-success-subtle px-2.5 py-1 rounded-[var(--radius-control)] border border-border text-metadata-ui font-semibold text-foreground ds-case-default tracking-normal flex items-center gap-1">
                    <Users className="h-3 w-3" />
                    {activity.leadName}
                </span>
            )}
        </div>
    );
}
