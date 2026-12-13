import type { Activity, ActivityPriority, ActivityStatus, ActivityType } from '@crm/back/contracts/activity';

export type ActivityGroupKey = 'overdue' | 'today' | 'tomorrow' | 'thisWeek' | 'later' | 'completed';

export interface ActivitySummaryCounts {
    total: number;
    pending: number;
    completed: number;
    overdue: number;
    today: number;
}

export const ACTIVITY_GROUP_META: Record<ActivityGroupKey, { title: string; colorClass: string }> = {
    overdue: { title: 'Atividades Atrasadas', colorClass: 'text-destructive-readable' },
    today: { title: 'Para Hoje', colorClass: 'text-primary' },
    tomorrow: { title: 'Para Amanhã', colorClass: 'text-muted-foreground' },
    thisWeek: { title: 'Esta Semana', colorClass: 'text-muted-foreground' },
    later: { title: 'Futuro / Sem Data', colorClass: 'text-muted-foreground' },
    completed: { title: 'Concluídas Recentemente', colorClass: 'text-success-readable' },
};

export const ACTIVITY_GROUP_ORDER: readonly ActivityGroupKey[] = [
    'overdue',
    'today',
    'tomorrow',
    'thisWeek',
    'later',
    'completed',
];

export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
    meeting: 'Reunião',
    call: 'Ligação',
    email: 'Email',
    task: 'Tarefa',
    note: 'Nota',
};

export const ACTIVITY_TYPE_COLORS: Record<ActivityType, string> = {
    meeting: 'text-foreground bg-surface-subtle border-border',
    call: 'text-foreground bg-success-subtle border-border',
    email: 'text-foreground bg-surface-subtle border-border',
    task: 'text-foreground bg-warning-subtle border-border',
    note: 'text-foreground bg-surface-subtle border-border',
};

export const ACTIVITY_PRIORITY_LABELS: Record<ActivityPriority, string> = {
    urgent: '🔥 Urgente',
    high: 'Alta',
    medium: 'Média',
    low: 'Baixa',
};

export const ACTIVITY_PRIORITY_COLORS: Record<ActivityPriority, string> = {
    urgent: 'text-foreground bg-destructive-subtle border border-destructive/30',
    high: 'text-foreground bg-warning-subtle border border-warning/30',
    medium: 'text-foreground bg-warning-subtle border border-border',
    low: 'text-foreground bg-surface-subtle border border-border',
};

export function computeActivityStats(
    activities: Activity[],
    now: Date = new Date(),
): ActivitySummaryCounts {
    const today = now.toISOString().split('T')[0];

    return {
        total: activities.length,
        pending: activities.filter((a) => a.status === 'pending').length,
        completed: activities.filter((a) => a.status === 'completed').length,
        overdue: activities.filter((a) => a.status === 'pending' && a.dueDate && a.dueDate < today).length,
        today: activities.filter((a) => a.dueDate === today).length,
    };
}

export function filterActivitiesList(
    activities: Activity[],
    searchTerm: string,
    filterStatus: ActivityStatus | 'all',
    filterType: ActivityType | 'all',
): Activity[] {
    const safeActivities = Array.isArray(activities) ? activities : [];
    const normalizedSearch = searchTerm.toLowerCase();
    return safeActivities.filter((activity) => {
        const matchesSearch =
            (activity.title || '').toLowerCase().includes(normalizedSearch) ||
            (activity.description || '').toLowerCase().includes(normalizedSearch);
        const matchesStatus = filterStatus === 'all' || activity.status === filterStatus;
        const matchesType = filterType === 'all' || activity.type === filterType;
        return matchesSearch && matchesStatus && matchesType;
    });
}

export function groupActivitiesByDate(
    activities: Activity[],
    now: Date = new Date(),
): Record<ActivityGroupKey, Activity[]> {
    const groups: Record<ActivityGroupKey, Activity[]> = {
        overdue: [],
        today: [],
        tomorrow: [],
        thisWeek: [],
        later: [],
        completed: [],
    };

    const today = now.toISOString().split('T')[0];
    const tomorrow = new Date(now.getTime() + 86400000).toISOString().split('T')[0];
    const weekEnd = new Date(now.getTime() + 604800000).toISOString().split('T')[0];

    activities.forEach((activity) => {
        if (activity.status === 'completed') {
            groups.completed.push(activity);
        } else if (activity.dueDate) {
            if (activity.dueDate < today) {
                groups.overdue.push(activity);
                groups.overdue.sort((a, b) => ((a.dueDate || '') > (b.dueDate || '') ? 1 : -1));
            } else if (activity.dueDate === today) {
                groups.today.push(activity);
            } else if (activity.dueDate === tomorrow) {
                groups.tomorrow.push(activity);
            } else if (activity.dueDate <= weekEnd) {
                groups.thisWeek.push(activity);
            } else {
                groups.later.push(activity);
            }
        } else {
            groups.later.push(activity);
        }
    });

    return groups;
}

export function formatActivityDueDate(dateStr: string): string {
    const date = new Date(dateStr);
    const userTimezoneOffset = date.getTimezoneOffset() * 60000;
    const adjustedDate = new Date(date.getTime() + userTimezoneOffset);
    return adjustedDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}
