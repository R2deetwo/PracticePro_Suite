
import { Task, TaskStatus } from '../types';

/** The eight palette colours the EventTypeForm offers (constants.PALETTE_COLORS)
 *  with the RGB values of their Tailwind 500 shade. Seeded firm event types
 *  store hex colours (e.g. Court Hearing #ef4444, Mention #f59e0b), and older
 *  rows may carry any hex — normalising them here means every surface that
 *  asks for an event-type colour gets the SAME representative colour instead
 *  of collapsing to the grey fallback. */
const EVENT_PALETTE: ReadonlyArray<{ name: string; rgb: readonly [number, number, number] }> = [
    { name: 'red', rgb: [239, 68, 68] },     // #ef4444
    { name: 'orange', rgb: [249, 115, 22] },  // #f97316
    { name: 'yellow', rgb: [234, 179, 8] },   // #eab308
    { name: 'green', rgb: [16, 185, 129] },   // #10b981
    { name: 'blue', rgb: [59, 130, 246] },    // #3b82f6
    { name: 'purple', rgb: [139, 92, 246] },  // #8b5cf6
    { name: 'pink', rgb: [236, 72, 153] },    // #ec4899
    { name: 'indigo', rgb: [99, 102, 241] },   // #6366f1
];

/** Common Tailwind/CSS colour words that are not in the palette — mapped to
 *  their nearest palette sibling so a stored 'amber' or 'emerald' still
 *  resolves to a visible dot colour. */
const COLOUR_ALIASES: Record<string, string> = {
    amber: 'yellow',
    lime: 'green',
    emerald: 'green',
    teal: 'green',
    cyan: 'blue',
    sky: 'blue',
    violet: 'purple',
    fuchsia: 'pink',
    rose: 'pink',
    crimson: 'red',
    tomato: 'red',
    fire: 'orange',
};

const hexToRgb = (hex: string): [number, number, number] | null => {
    const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
    if (!match) return null;
    const raw = match[1];
    const full = raw.length === 3 ? raw.split('').map(c => c + c).join('') : raw;
    return [
        parseInt(full.slice(0, 2), 16),
        parseInt(full.slice(2, 4), 16),
        parseInt(full.slice(4, 6), 16),
    ];
};

/** Normalise any stored colour value (palette name, hex, common colour word)
 *  to one of the eight palette names. Returns undefined when the value is
 *  empty or unrecognised — callers decide the fallback. */
export const normalizeEventColor = (color?: string | null): string | undefined => {
    if (!color) return undefined;
    const trimmed = color.trim().toLowerCase();
    if (!trimmed) return undefined;
    if (EVENT_PALETTE.some(p => p.name === trimmed)) return trimmed;
    if (COLOUR_ALIASES[trimmed]) return COLOUR_ALIASES[trimmed];
    const rgb = hexToRgb(trimmed);
    if (!rgb) return undefined;
    let nearest = EVENT_PALETTE[0];
    let best = Infinity;
    for (const entry of EVENT_PALETTE) {
        const [r, g, b] = entry.rgb;
        const dist = (rgb[0] - r) ** 2 + (rgb[1] - g) ** 2 + (rgb[2] - b) ** 2;
        if (dist < best) {
            best = dist;
            nearest = entry;
        }
    }
    return nearest.name;
};

/** Stable FNV-1a hash of the lowercased type name, folded onto the palette —
 *  an event type the firm never defined still keeps ONE representative colour
 *  across every render (never grey, never random per render). */
const paletteColorForType = (typeName: string): string => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < typeName.length; i++) {
        hash ^= typeName.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return EVENT_PALETTE[hash % EVENT_PALETTE.length].name;
};

const normalizeTypeName = (value: string): string =>
    value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Resolve the representative colour for an event TYPE string against the
 *  firm's eventTypes list. Order: exact name → normalised name → the firm
 *  type contains the event type or vice versa ('Hearing' ↔ 'Court Hearing',
 *  legacy Vox/AI aliases) → stable hash colour. Never returns grey for a
 *  real event. */
export const resolveEventColor = (
    eventType: string,
    eventTypes?: ReadonlyArray<{ name?: string | null; color?: string | null }> | null,
): string => {
    const type = (eventType || '').trim();
    if (!type) return 'blue';
    const list = eventTypes || [];
    const exact = list.find(et => et?.name === type);
    const exactColor = normalizeEventColor(exact?.color);
    if (exactColor) return exactColor;

    const needle = normalizeTypeName(type);
    if (needle) {
        for (const et of list) {
            if (normalizeTypeName(et?.name || '') === needle) {
                const color = normalizeEventColor(et?.color);
                if (color) return color;
            }
        }
        for (const et of list) {
            const hay = normalizeTypeName(et?.name || '');
            if (hay && (hay.includes(needle) || needle.includes(hay))) {
                const color = normalizeEventColor(et?.color);
                if (color) return color;
            }
        }
    }
    return paletteColorForType(needle || type.toLowerCase());
};

export const resolveEventColorClass = (
    eventType: string,
    eventTypes?: ReadonlyArray<{ name?: string | null; color?: string | null }> | null,
): string => getEventTypeColorClass(resolveEventColor(eventType, eventTypes));

export const getEventTypeColorClass = (color: string) => {
    const normalized = normalizeEventColor(color) || 'dim';
    switch (normalized) {
        case 'red': return 'bg-red-500';
        case 'orange': return 'bg-orange-500';
        case 'yellow': return 'bg-yellow-500';
        case 'green': return 'bg-green-500';
        case 'blue': return 'bg-blue-500';
        case 'purple': return 'bg-purple-500';
        case 'pink': return 'bg-pink-500';
        case 'indigo': return 'bg-indigo-500';
        default: return 'bg-dim-500';
    }
};

export const getBorderColorClass = (color: string) => {
    const colorMap: Record<string, string> = {
        red: 'border-red-400',
        orange: 'border-orange-400',
        yellow: 'border-yellow-400',
        green: 'border-green-400',
        blue: 'border-blue-400',
        purple: 'border-purple-400',
        pink: 'border-pink-400',
        indigo: 'border-indigo-400',
    };
    return colorMap[color] || 'border-dim-400';
};


export const getEventTypeBadgeClass = (color: string, type: 'badge' | 'bg-opacity-20' | 'bg' | 'calendar-tile' = 'badge') => {
    switch (type) {
        case 'calendar-tile':
            // Pastel backgrounds, stronger text, solid left border
            switch (color) {
                case 'red': return 'bg-red-100 dark:bg-red-900/40 text-red-900 dark:text-red-100 border-l-red-500';
                case 'orange': return 'bg-orange-100 dark:bg-orange-900/40 text-orange-900 dark:text-orange-100 border-l-orange-500';
                case 'yellow': return 'bg-yellow-100 dark:bg-yellow-900/40 text-yellow-900 dark:text-yellow-100 border-l-yellow-500';
                case 'green': return 'bg-green-100 dark:bg-green-900/40 text-green-900 dark:text-green-100 border-l-green-500';
                case 'blue': return 'bg-blue-100 dark:bg-blue-900/40 text-blue-900 dark:text-blue-100 border-l-blue-500';
                case 'purple': return 'bg-purple-100 dark:bg-purple-900/40 text-purple-900 dark:text-purple-100 border-l-purple-500';
                case 'pink': return 'bg-pink-100 dark:bg-pink-900/40 text-pink-900 dark:text-pink-100 border-l-pink-500';
                case 'indigo': return 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-900 dark:text-indigo-100 border-l-indigo-500';
                default: return 'bg-slate-100 dark:bg-dim-800 text-slate-900 dark:text-dim-100 border-l-dim-500';
            }
        case 'bg-opacity-20':
            switch (color) {
                case 'red': return 'bg-red-500/20 dark:bg-red-500/30';
                case 'orange': return 'bg-orange-500/20 dark:bg-orange-500/30';
                case 'yellow': return 'bg-yellow-500/20 dark:bg-yellow-500/30';
                case 'green': return 'bg-green-500/20 dark:bg-green-500/30';
                case 'blue': return 'bg-blue-500/20 dark:bg-blue-500/30';
                case 'purple': return 'bg-purple-500/20 dark:bg-purple-500/30';
                case 'pink': return 'bg-pink-500/20 dark:bg-pink-500/30';
                case 'indigo': return 'bg-indigo-500/20 dark:bg-indigo-500/30';
                default: return 'bg-slate-500/20 dark:bg-dim-500/30';
            }
        case 'bg':
            switch (color) {
                case 'red': return 'bg-red-500';
                case 'orange': return 'bg-orange-500';
                case 'yellow': return 'bg-yellow-500';
                case 'green': return 'bg-green-500';
                case 'blue': return 'bg-blue-500';
                case 'purple': return 'bg-purple-500';
                case 'pink': return 'bg-pink-500';
                case 'indigo': return 'bg-indigo-500';
                default: return 'bg-dim-500';
            }
        default: // badge
            switch (color) {
                case 'red': return 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300';
                case 'orange': return 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300';
                case 'yellow': return 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300';
                case 'green': return 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300';
                case 'blue': return 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300';
                case 'purple': return 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300';
                case 'pink': return 'bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-300';
                case 'indigo': return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-300';
                default: return 'bg-slate-100 text-slate-800 dark:bg-dim-700 dark:text-dim-300';
            }
    }
};

export const formatDueDate = (dueDateString: string | null): string => {
    if (!dueDateString) {
        return '';
    }

    const dueDate = new Date(dueDateString);
    if (isNaN(dueDate.getTime())) {
        return 'Invalid date';
    }
    const today = new Date();

    // Reset time to 00:00:00 for accurate day difference calculation
    dueDate.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);

    const diffTime = dueDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
        return "Due today";
    } else if (diffDays === 1) {
        return "Due tomorrow";
    } else if (diffDays > 1) {
        return `Due in ${diffDays} days`;
    } else if (diffDays === -1) {
        return "Overdue by 1 day";
    } else {
        return `Overdue by ${Math.abs(diffDays)} days`;
    }
};

export const getDueDateColor = (dueDateString: string | null | undefined): string => {
    if (!dueDateString) {
        return 'text-slate-500 dark:text-dim-400';
    }
    const dueDate = new Date(dueDateString);
    if (isNaN(dueDate.getTime())) {
        return 'text-red-600 dark:text-red-500 font-semibold';
    }
    const today = new Date();
    dueDate.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);
    const diffTime = dueDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) { // Overdue
        return 'text-red-600 dark:text-red-500 font-semibold';
    } else if (diffDays <= 3) { // Due soon
        return 'text-yellow-600 dark:text-yellow-500 font-semibold';
    } else { // Due later
        return 'text-slate-500 dark:text-dim-400';
    }
}

export const getDueDateBorderColor = (dueDateString: string | null | undefined): string => {
    if (!dueDateString) {
        return 'border-slate-300 dark:border-slate-600';
    }
    const dueDate = new Date(dueDateString);
    if (isNaN(dueDate.getTime())) {
        return 'border-red-500';
    }
    const today = new Date();
    dueDate.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);
    const diffTime = dueDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) { // Overdue
        return 'border-red-500';
    } else if (diffDays <= 3) { // Due soon
        return 'border-yellow-500';
    } else { // Due later
        return 'border-slate-300 dark:border-slate-600';
    }
};

export const getHighlightColorForTask = (task: Task): 'red' | 'orange' | 'blue' => {
    if (!task.dueDate || task.status === 'done') {
        return 'blue';
    }

    const dueDate = new Date(task.dueDate);
    const today = new Date();
    // Reset time for accurate day difference
    dueDate.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);

    const diffTime = dueDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
        return 'red'; // Overdue
    } else if (diffDays <= 3) {
        return 'orange'; // Due soon
    } else {
        return 'blue'; // Due later
    }
};

export const getInitials = (name: string | null | undefined): string => {
    if (!name) return '?';
    const cleanedName = name.replace(/[,.]/g, '');
    const names = cleanedName.split(' ').filter(Boolean);
    if (names.length > 1) {
        return `${names[0][0]}${names[names.length - 1][0]}`.toUpperCase();
    }
    if (names.length === 1 && names[0].length > 1) {
        return names[0].substring(0, 2).toUpperCase();
    }
    if (names.length === 1) {
        return names[0].toUpperCase();
    }
    return '?';
};

const colors = [
    'bg-red-700', 'bg-orange-800', 'bg-amber-800', 'bg-lime-800',
    'bg-green-800', 'bg-emerald-800', 'bg-teal-800', 'bg-cyan-800',
    'bg-sky-700', 'bg-blue-700', 'bg-indigo-700', 'bg-violet-700',
    'bg-purple-700', 'bg-fuchsia-800', 'bg-pink-700', 'bg-rose-700'
];

export const getUserColor = (name: string | null | undefined): string => {
    let hash = 0;
    if (!name || name.length === 0) return colors[0];
    for (let i = 0; i < name.length; i++) {
        const char = name.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash |= 0; // Convert to 32bit integer
    }
    const index = Math.abs(hash) % colors.length;
    return colors[index];
};

export const timeAgo = (dateString: string): string => {
    if (!dateString) return '';
    const date = new Date(dateString);
    const now = new Date();
    const seconds = Math.round((now.getTime() - date.getTime()) / 1000);

    if (seconds < 60) return 'just now';

    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;

    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours}h ago`;

    const days = Math.round(hours / 24);
    return `${days}d ago`;
};
