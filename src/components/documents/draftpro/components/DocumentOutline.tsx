/**
 * DocumentOutline.tsx — the rebuilt DraftPro navigation panel (master brief
 * §7.3): a collapsible left panel listing the document's headings and
 * subheadings. Clicking a heading jumps straight to it — particularly
 * valuable for long pleadings, affidavits, written addresses and contracts.
 * Updates live from the editor state; collapses to nothing when hidden.
 */
import React, { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { PanelLeft } from 'lucide-react';
import { Button } from '../../../ui/Button';

interface OutlineEntry {
    level: number;
    text: string;
    pos: number;
}

function collectOutline(editor: Editor): OutlineEntry[] {
    const entries: OutlineEntry[] = [];
    editor.state.doc.forEach((node, offset) => {
        if (node.type.name === 'heading') {
            const text = node.textContent.trim();
            if (text) entries.push({ level: node.attrs.level as number, text, pos: offset });
        }
    });
    return entries;
}

export const DocumentOutline: React.FC<{
    editor: Editor | null;
    onClose: () => void;
}> = ({ editor, onClose }) => {
    const [entries, setEntries] = useState<OutlineEntry[]>([]);

    useEffect(() => {
        if (!editor) return;
        const update = () => setEntries(collectOutline(editor));
        update();
        editor.on('update', update);
        return () => { editor.off('update', update); };
    }, [editor]);

    const jump = (pos: number) => {
        if (!editor) return;
        try {
            const tr = editor.state.tr;
            tr.setSelection(TextSelection.near(editor.state.doc.resolve(Math.max(0, pos + 1)), 1));
            tr.scrollIntoView();
            editor.view.dispatch(tr);
            editor.commands.focus();
        } catch {
            /* position became stale mid-render — ignore */
        }
    };

    return (
        <aside
            className="w-52 shrink-0 h-full overflow-y-auto custom-scrollbar bg-white dark:bg-zinc-900 border-r border-slate-200 dark:border-zinc-800 py-2"
            aria-label="Document outline"
        >
            <div className="flex items-center justify-between px-2 pb-1.5">
                <span className="text-3xs uppercase font-bold text-slate-400 dark:text-zinc-500 tracking-tight">Outline</span>
                <Button
                    variant="bare"
                    iconOnly
                    aria-label="Hide outline"
                    onClick={onClose}
                    className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                    title="Hide outline"
                >
                    <PanelLeft className="w-3.5 h-3.5" />
                </Button>
            </div>
            {entries.length === 0 ? (
                <p className="px-2 py-3 text-2xs text-slate-400 dark:text-zinc-500 leading-relaxed">
                    No headings yet. Apply a heading style (Home → Heading) to build the outline.
                </p>
            ) : (
                <ul className="px-1">
                    {entries.map((e, i) => (
                        <li key={`${e.pos}-${i}`}>
                            <Button
                                variant="bare"
                                onClick={() => jump(e.pos)}
                                className={`w-full text-left text-xs leading-snug px-1.5 py-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 truncate ${
                                    e.level === 1 ? 'font-bold' : e.level === 2 ? 'font-medium pl-3' : 'pl-5'
                                }`}
                                style={{ paddingLeft: e.level > 2 ? (e.level - 1) * 10 : undefined }}
                                title={e.text}
                            >
                                {e.text}
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
        </aside>
    );
};

export default DocumentOutline;
