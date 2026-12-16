import React, { useRef, useState } from 'react';
import { NoteSection } from '../../types';
import { Button, Input, Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui';
import { getEventTypeBadgeClass } from '../../utils/colorUtils';
import { InlinePromptDialog } from './InlinePromptDialog';

/**
 * SectionBar — the Notebook → Section strip for the Practice Notes workspace
 * (§3.2): every real notebook renders its sections horizontally with add,
 * rename, colour, reorder, move and delete actions. Sections ALWAYS keep
 * their pages reachable: deletion sweeps pages into the first surviving
 * sibling (server-side), so nothing can orphan.
 */

const SECTION_COLORS = ['blue', 'green', 'amber', 'red', 'purple', 'pink', 'indigo', 'slate'];

interface SectionBarProps {
    sections: NoteSection[];
    selectedSectionId: string | null;
    onSelectSection: (id: string | null) => void;
    onCreateSection: (name: string, color: string) => void;
    onRenameSection: (section: NoteSection, name: string) => void;
    onColorSection: (section: NoteSection, color: string) => void;
    onDeleteSection: (section: NoteSection) => void;
    onMoveSection: (section: NoteSection, direction: -1 | 1) => void;
    sectionCountHint?: string;
}

const PlusIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
    </svg>
);

const MoreIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
    </svg>
);

export const SectionBar: React.FC<SectionBarProps> = ({
    sections, selectedSectionId, onSelectSection, onCreateSection, onRenameSection, onColorSection, onDeleteSection, onMoveSection,
}) => {
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const menuAnchorRef = useRef<HTMLButtonElement | null>(null);
    const [creating, setCreating] = useState(false);
    const [newName, setNewName] = useState('');
    const [renameSection, setRenameSection] = useState<NoteSection | null>(null);

    const commitCreate = () => {
        const name = newName.trim();
        if (name) onCreateSection(name, SECTION_COLORS[(sections.length) % SECTION_COLORS.length]);
        setNewName('');
        setCreating(false);
    };

    return (
        <div className="flex items-center gap-1 px-3 py-1.5 border-b border-slate-200 dark:border-dim-700 bg-slate-50/60 dark:bg-zinc-900/40 overflow-x-auto custom-scrollbar flex-shrink-0" role="tablist" aria-label="Notebook sections">
            <Button
                variant="bare"
                role="tab"
                aria-selected={selectedSectionId === null}
                onClick={() => onSelectSection(null)}
                className={`flex-shrink-0 !px-2.5 !py-1 !text-xs rounded-md font-semibold transition-colors ${
                    selectedSectionId === null
                        ? 'bg-white dark:bg-zinc-700 text-slate-900 dark:text-white shadow-sm border border-slate-200 dark:border-dim-700'
                        : 'text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200 hover:bg-white/60 dark:hover:bg-zinc-800/60'
                }`}
            >
                All pages
            </Button>
            {sections.map((section, idx) => {
                const active = selectedSectionId === section.id;
                return (
                    <div key={section.id} className="relative flex-shrink-0 flex items-center">
                        <Button
                            variant="bare"
                            role="tab"
                            aria-selected={active}
                            onClick={() => onSelectSection(section.id)}
                            className={`flex items-center !gap-1.5 !px-2.5 !py-1 !text-xs rounded-md font-semibold transition-colors ${
                                active
                                    ? 'bg-white dark:bg-zinc-700 text-slate-900 dark:text-white shadow-sm border border-slate-200 dark:border-dim-700'
                                    : 'text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200 hover:bg-white/60 dark:hover:bg-zinc-800/60'
                            }`}
                        >
                            <span className={`w-1.5 h-1.5 rounded-full ${section.color ? getEventTypeBadgeClass(section.color, 'bg') : 'bg-slate-400'}`} aria-hidden="true" />
                            <span className="max-w-[160px] truncate">{section.name}</span>
                        </Button>
                        <Button
                            variant="bare" size="sm" iconOnly
                            onClick={(e: any) => { e.stopPropagation(); setMenuFor(menuFor === section.id ? null : section.id); }}
                            aria-label={`Section actions for ${section.name}`}
                            title="Section actions"
                            ref={menuFor === section.id ? menuAnchorRef : undefined}
                            className={`h-5 w-5 !px-0 ml-0.5 ${active ? 'text-slate-600 dark:text-zinc-300' : 'text-slate-300 dark:text-zinc-600'}`}
                            icon={MoreIcon}
                        />
                        <Menu
                            anchorRef={menuAnchorRef}
                            open={menuFor === section.id}
                            onClose={() => setMenuFor(null)}
                            ariaLabel={`Actions for section ${section.name}`}
                            align="start"
                        >
                            <MenuItem onClick={() => { setRenameSection(section); setMenuFor(null); }}>Rename section…</MenuItem>
                            <MenuItem onClick={() => { onMoveSection(section, -1); setMenuFor(null); }} disabled={idx === 0}>Move left</MenuItem>
                            <MenuItem onClick={() => { onMoveSection(section, 1); setMenuFor(null); }} disabled={idx === sections.length - 1}>Move right</MenuItem>
                            <MenuSeparator />
                            <MenuLabel>Colour</MenuLabel>
                            <div className="flex flex-wrap gap-1.5 px-3 pb-2">
                                {SECTION_COLORS.map(c => (
                                    <Button
                                        key={c}
                                        variant="bare"
                                        onClick={() => { onColorSection(section, c); setMenuFor(null); }}
                                        aria-label={`Set section colour ${c}`}
                                        className={`!p-0 w-[18px] h-[18px] rounded-full border-2 transition-transform hover:scale-110 ${section.color === c ? 'border-slate-700 dark:border-white' : 'border-transparent'} ${getEventTypeBadgeClass(c, 'bg')}`}
                                    />
                                ))}
                            </div>
                            <MenuSeparator />
                            <MenuItem danger onClick={() => { onDeleteSection(section); setMenuFor(null); }}>
                                Delete section… <span className="text-3xs opacity-70">(pages move to the next section)</span>
                            </MenuItem>
                        </Menu>
                    </div>
                );
            })}
            {creating ? (
                <span className="flex items-center gap-1 flex-shrink-0">
                    <Input
                        autoFocus
                        styleVariant="bare"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') commitCreate(); if (e.key === 'Escape') { setCreating(false); setNewName(''); } }}
                        placeholder="Section name"
                        aria-label="New section name"
                        className="w-32 px-2 py-1 text-xs rounded-md border border-primary-400 bg-white dark:bg-zinc-800 text-slate-800 dark:text-zinc-100 focus:outline-none focus-visible:ring-0 shadow-none"
                    />
                    <Button variant="primary" size="sm" onClick={commitCreate} className="!px-2 !py-1 h-7 text-2xs">Add</Button>
                </span>
            ) : (
                <Button
                    variant="bare" size="sm" iconOnly
                    onClick={() => setCreating(true)}
                    aria-label="Add section"
                    title="Add a section — group pages inside this notebook"
                    className="h-6 w-6 !px-0 flex-shrink-0 text-slate-400 dark:text-zinc-500 hover:text-primary-600"
                    icon={PlusIcon}
                />
            )}
            <InlinePromptDialog
                open={!!renameSection}
                title="Rename section"
                label="Sections group pages inside this notebook."
                initialValue={renameSection?.name || ''}
                placeholder="Section name"
                confirmLabel="Rename"
                onConfirm={(v) => {
                    if (renameSection && v) onRenameSection(renameSection, v);
                    setRenameSection(null);
                }}
                onCancel={() => setRenameSection(null)}
            />
        </div>
    );
};

export default SectionBar;
