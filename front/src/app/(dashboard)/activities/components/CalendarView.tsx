import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Activity } from '@crm/back/contracts/activity';

interface CalendarViewProps {
    activities: Activity[];
    onActivityClick: (activity: Activity) => void;
}

function buildCalendarDays(year: number, month: number): Date[] {
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const daysArray: Date[] = [];

    const firstDayOfWeek = firstDay.getDay();
    for (let i = firstDayOfWeek - 1; i >= 0; i--) {
        daysArray.push(new Date(year, month, -i));
    }

    for (let i = 1; i <= lastDay.getDate(); i++) {
        daysArray.push(new Date(year, month, i));
    }

    const remainingDays = 42 - daysArray.length;
    for (let i = 1; i <= remainingDays; i++) {
        daysArray.push(new Date(year, month + 1, i));
    }

    return daysArray;
}

function dateKey(date: Date) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

export const CalendarView = ({ activities, onActivityClick }: CalendarViewProps) => {
    const [today] = useState(() => new Date());
    const [displayMonth, setDisplayMonth] = useState(today);
    const currentMonth = displayMonth.getMonth();
    const currentYear = displayMonth.getFullYear();

    function changeMonth(direction: number) {
        setDisplayMonth((month) => new Date(month.getFullYear(), month.getMonth() + direction, 1));
    }

    const daysInMonth = useMemo(
        () => buildCalendarDays(currentYear, currentMonth),
        [currentYear, currentMonth],
    );

    // Agrupar atividades por data
    const activitiesByDate = useMemo(() => {
        const grouped: Record<string, Activity[]> = {};

        activities.forEach(activity => {
            if (activity.dueDate) {
                const dateKey = activity.dueDate;
                if (!grouped[dateKey]) {
                    grouped[dateKey] = [];
                }
                grouped[dateKey].push(activity);
            }
        });

        return grouped;
    }, [activities]);

    const isCurrentMonth = (date: Date) => {
        return date.getMonth() === currentMonth;
    };

    const monthNames = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
        'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

    return (
        <div className="glass-card p-6 rounded-[var(--radius-panel)] bg-card border border-border shadow-card-ui">
            {/* Header */}
            <div className="flex items-center justify-between mb-8 pb-6 border-b border-border">
                <h2 className="text-metric-ui font-semibold text-foreground tracking-normal">
                    {monthNames[currentMonth]} <span className="text-muted-foreground/60">{currentYear}</span>
                </h2>
                <div className="flex gap-2">
                    <button type="button" aria-label="Mês anterior" onClick={() => changeMonth(-1)} className="p-2 hover:bg-accent rounded-[var(--radius-panel)] transition-colors text-muted-foreground hover:text-foreground border border-transparent hover:border-border/50">
                        <ChevronLeft className="h-5 w-5" />
                    </button>
                    <button type="button" onClick={() => setDisplayMonth(today)} className="px-4 py-2 bg-accent hover:bg-accent/80 rounded-[var(--radius-panel)] text-metadata-ui font-semibold ds-case-default tracking-normal transition-colors text-foreground border border-border/50">
                        Hoje
                    </button>
                    <button type="button" aria-label="Próximo mês" onClick={() => changeMonth(1)} className="p-2 hover:bg-accent rounded-[var(--radius-panel)] transition-colors text-muted-foreground hover:text-foreground border border-transparent hover:border-border/50">
                        <ChevronRight className="h-5 w-5" />
                    </button>
                </div>
            </div>

            {/* Dias da semana */}
            <div className="grid grid-cols-7 gap-2 mb-4 border-b border-border/50 pb-4">
                {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map(day => (
                    <div key={day} className="text-center text-metadata-ui font-semibold text-muted-foreground ds-case-default tracking-normal">
                        {day}
                    </div>
                ))}
            </div>

            {/* Grid de dias */}
            <div className="grid grid-cols-7 gap-2">
                {daysInMonth.map((date) => {
                    const dayKey = dateKey(date);
                    const dayActivities = activitiesByDate[dayKey] || [];
                    const isCurrentDay = dayKey === dateKey(today);
                    const isOtherMonth = !isCurrentMonth(date);

                    return (
                        <div
                            key={dayKey}
                            className={`
                                min-h-24 p-2 rounded-[var(--radius-control)] border transition-all cursor-pointer
                                ${isCurrentDay ? 'bg-primary/10 border-primary ring-1 ring-primary/50' : 'border-border/50 hover:border-border hover:bg-accent/50'}
                                ${isOtherMonth ? 'opacity-30' : ''}
                            `}
                        >
                            <div className={`text-body-ui font-bold mb-1 ${isCurrentDay ? 'text-primary' : 'text-muted-foreground'}`}>
                                {date.getDate()}
                            </div>

                            {/* Atividades do dia */}
                            <div className="max-h-32 space-y-1 overflow-y-auto">
                                {dayActivities.map(activity => (
                                    <button
                                        type="button"
                                        key={activity.id}
                                        onClick={() => onActivityClick(activity)}
                                        className={`
                                            focus-ring block w-full text-left text-metadata-ui px-2 py-1.5 rounded-[var(--radius-control)] truncate font-semibold ds-case-default tracking-normal cursor-pointer border transition-all hover:scale-[1.02] active:scale-95
                                            ${activity.type === 'meeting' ? 'bg-stage-proposal/10 text-stage-proposal border-stage-proposal/20 hover:bg-stage-proposal/20' : ''}
                                            ${activity.type === 'call' ? 'bg-success/10 text-success border-success/20 hover:bg-success/20' : ''}
                                            ${activity.type === 'task' ? 'bg-warning/10 text-warning border-warning/20 hover:bg-warning/20' : ''}
                                            ${activity.type === 'email' ? 'bg-primary/10 text-primary border-primary/20 hover:bg-primary/20' : ''}
                                            ${activity.type === 'note' ? 'bg-muted text-muted-foreground border-border hover:bg-muted/80' : ''}
                                        `}
                                        title={activity.title}
                                    >
                                        {activity.dueTime && `${activity.dueTime} `}
                                        {activity.title}
                                    </button>
                                ))}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Legenda */}
            <div className="flex flex-wrap gap-4 mt-6 pt-6 border-t border-border">
                <div className="flex items-center gap-2 text-metadata-ui font-semibold ds-case-default tracking-normal">
                    <div className="w-2.5 h-2.5 rounded-full bg-stage-proposal/20 border border-stage-proposal/30"></div>
                    <span className="text-muted-foreground">Reunião</span>
                </div>
                <div className="flex items-center gap-2 text-metadata-ui font-semibold ds-case-default tracking-normal">
                    <div className="w-2.5 h-2.5 rounded-full bg-success/20 border border-success/30"></div>
                    <span className="text-muted-foreground">Ligação</span>
                </div>
                <div className="flex items-center gap-2 text-metadata-ui font-semibold ds-case-default tracking-normal">
                    <div className="w-2.5 h-2.5 rounded-full bg-warning/20 border border-warning/30"></div>
                    <span className="text-muted-foreground">Tarefa</span>
                </div>
                <div className="flex items-center gap-2 text-metadata-ui font-semibold ds-case-default tracking-normal">
                    <div className="w-2.5 h-2.5 rounded-full bg-primary/20 border border-primary/30"></div>
                    <span className="text-muted-foreground">Email</span>
                </div>
                <div className="flex items-center gap-2 text-metadata-ui font-semibold ds-case-default tracking-normal">
                    <div className="w-2.5 h-2.5 rounded-full bg-muted border border-border"></div>
                    <span className="text-muted-foreground">Nota</span>
                </div>
            </div>
        </div>
    );
};
