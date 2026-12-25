import React, { useEffect, useRef, useState } from 'react';
import { Button, Input } from '../ui';
import { Z_CLASS } from '../../overlays/constants';

/**
 * InlinePromptDialog — the app-native replacement for native OS prompt
 * dialogs inside the Practice Notes workspace. Phase 1 (UX-58) banned every
 * native
 * dialog: prompts are unreachable on Android/Capacitor and unstyleable,
 * so a rename or a link target must be collected through real UI. This is
 * a deliberately small, local dialog — one labelled input, confirm on
 * Enter, Escape/backdrop cancels — rendered at the workspace root so the
 * dark OLED theme and focus ring come from the design tokens.
 */

interface InlinePromptDialogProps {
    open: boolean;
    title: string;
    label?: string;
    initialValue?: string;
    placeholder?: string;
    confirmLabel?: string;
    /** When true, an empty value confirms (e.g. clearing a link). */
    allowEmpty?: boolean;
    onConfirm: (value: string) => void;
    onCancel: () => void;
}

export const InlinePromptDialog: React.FC<InlinePromptDialogProps> = ({
    open,
    title,
    label,
    initialValue = '',
    placeholder,
    confirmLabel = 'Save',
    allowEmpty = false,
    onConfirm,
    onCancel,
}) => {
    const [value, setValue] = useState(initialValue);
    const inputRef = useRef<HTMLInputElement | null>(null);

    // Re-seed the field each time a new prompt opens and put the caret at
    // the end of the existing text (rename flows select-all behaviour).
    useEffect(() => {
        if (!open) return;
        setValue(initialValue);
        const id = window.setTimeout(() => {
            const el = inputRef.current;
            if (!el) return;
            el.focus();
            el.select();
        }, 30);
        return () => window.clearTimeout(id);
    }, [open, initialValue]);

    if (!open) return null;

    const commit = () => {
        const v = value.trim();
        if (!v && !allowEmpty) return;
        onConfirm(v);
    };

    return (
        <div
            className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 bg-black/50 dark:bg-black/70`}
            role="presentation"
            onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
        >
            <div
                className="w-full max-w-sm rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-dim-700 shadow-xl p-4"
                role="dialog"
                aria-modal="true"
                aria-label={title}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') onCancel();
                    if (e.key === 'Enter') commit();
                }}
            >
                <p className="text-sm font-bold text-slate-900 dark:text-white">{title}</p>
                {label && <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">{label}</p>}
                <Input
                    ref={inputRef as never}
                    styleVariant="bare"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder={placeholder}
                    aria-label={title}
                    className="mt-3 w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-dim-700 bg-slate-50 dark:bg-zinc-900/60 text-slate-800 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-primary-400"
                />
                <div className="mt-4 flex items-center justify-end gap-2">
                    <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
                    <Button
                        variant="primary" size="sm"
                        onClick={commit}
                        disabled={!allowEmpty && !value.trim()}
                    >
                        {confirmLabel}
                    </Button>
                </div>
            </div>
        </div>
    );
};

export default InlinePromptDialog;
