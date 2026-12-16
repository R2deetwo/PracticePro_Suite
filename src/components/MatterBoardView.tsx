
import React, { useState, useEffect, useMemo } from 'react';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';
import { Matter, MatterStage, WorkflowDefinition, MatterType, Contact, User, UserRole, ModalType } from '../types';
import ScrollArrows from './ScrollArrows';
import Tooltip from './Tooltip';
import { formatDueDate, getDueDateColor, getDueDateBorderColor, getInitials, getUserColor } from '../utils/colorUtils';
import { useProduct, useTerminology } from '../contexts/ProductContext';
import { ShieldCheckIcon } from '../constants';
import InlineMatterReview from './InlineMatterReview';
import { resolveContactById } from '../utils/resolveContact';

// Define local interface for enriched matter (consistent with List view logic, but passed down)
interface EnrichedMatter extends Matter {
    hasExternalAccess: boolean;
    nextDeadline: { date: string; title: string } | null;
}

// --- Sub-Components ---
const MatterCard: React.FC<{ matter: EnrichedMatter; index: number; workflow: WorkflowDefinition | undefined, contacts: Contact[], users: User[], onViewDetails: (id: string) => void; }> = ({ matter, index, workflow, contacts, users, onViewDetails }) => {
    const { isProperty } = useProduct();
    const terminology = useTerminology();
    const client = resolveContactById(contacts, matter.clientId);
    // Assignee avatars — resolved from the users prop (same convention as
    // the list view's MatterCardItem), rendered on their OWN line below the
    // info row for consistent wrapping on every card.
    const assignedUsers = (matter.assignedUsers || []).map(id => users.find(u => u.id === id)).filter(Boolean) as User[];

    const matterWorkflow = workflow
        ? matter.subCategory
            ? workflow.subCategories?.[matter.subCategory]
            : workflow.default
        : undefined;

    const totalStages = matterWorkflow?.stages.length || 1;
    const rawStageIndex = matterWorkflow?.stages.indexOf(matter.stage) ?? -1;
    // FIX: indexOf returns -1 when stage not found — clamp to 0 to prevent
    // negative progress bar widths for matters in "Other" (off-workflow) column
    const currentStageIndex = rawStageIndex < 0 ? 0 : rawStageIndex;
    const progressPercent = totalStages > 1 ? (currentStageIndex / (totalStages - 1)) * 100 : 100;

    // Determine visual urgency based on deadline if it exists, otherwise default border
    const urgencyBorderClass = matter.nextDeadline ? getDueDateBorderColor(matter.nextDeadline.date) : 'border-slate-200 dark:border-dim-700';

    return (
        <Draggable draggableId={matter.id} index={index}>
            {(provided, snapshot) => (
                <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    onClick={() => onViewDetails(matter.id)}
                    className={`group bg-white dark:bg-slate-800 p-3 rounded-lg shadow-sm border-l-4 mb-3 transition-all duration-200 cursor-pointer ${urgencyBorderClass} ${snapshot.isDragging ? 'shadow-2xl scale-105' : 'hover:shadow-md'}`}
                >
                    <div className="flex justify-between items-start mb-1">
                        <Tooltip text={matter.title} checkForTruncation>
                            <p className="font-bold text-sm text-slate-800 dark:text-white truncate pr-2">{matter.title}</p>
                        </Tooltip>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                            <InlineMatterReview matter={matter} />
                            {matter.hasExternalAccess && (
                                <Tooltip text={isProperty ? 'Shared with External Partner' : 'Shared with External Counsel'}>
                                    <ShieldCheckIcon className="w-3.5 h-3.5 text-teal-600 flex-shrink-0" />
                                </Tooltip>
                            )}
                        </div>
                    </div>

                    <Tooltip text={client?.name || `Unknown ${terminology.client}`} checkForTruncation>
                        <p className="text-xs font-medium text-slate-500 dark:text-dim-400 truncate mb-2">{client?.name || `Unknown ${terminology.client}`}</p>
                    </Tooltip>

                    {/* Assignee avatar badges on their OWN line — same placement
                        rule as the list cards, so titles never affect wrapping. */}
                    {assignedUsers.length > 0 && (
                        <div className="flex items-center mb-2">
                            <span className="flex -space-x-1" aria-label={`${assignedUsers.length} assigned`}>
                                {assignedUsers.slice(0, 4).map((user: any) => (
                                    <div key={user.id} className={`w-4 h-4 rounded-full border border-white dark:border-zinc-800 flex items-center justify-center text-[7px] text-white font-bold ${getUserColor(user.name)}`}>{getInitials(user.name)}</div>
                                ))}
                            </span>
                        </div>
                    )}

                    {matter.nextDeadline ? (
                        <div className="mb-2 text-xs bg-slate-50 dark:bg-zinc-700/50 p-1.5 rounded border border-slate-100 dark:border-dim-700">
                            <span className="font-semibold text-2xs uppercase text-dim-500 dark:text-dim-400 block">Next Deadline</span>
                            <div className="flex justify-between items-center mt-0.5">
                                <span className="truncate max-w-[120px] text-slate-700 dark:text-dim-300" title={matter.nextDeadline.title}>{matter.nextDeadline.title}</span>
                                <span className={`font-bold ${getDueDateColor(matter.nextDeadline.date)}`}>{formatDueDate(matter.nextDeadline.date)}</span>
                            </div>
                        </div>
                    ) : (
                        <div className="mb-2 h-1"></div> // Spacer
                    )}

                    <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-700">
                        <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-1">
                            <div className="bg-primary-500 h-1 rounded-full" style={{ width: `${progressPercent}%` }}></div>
                        </div>
                    </div>
                </div>
            )}
        </Draggable>
    );
};

const MatterColumn: React.FC<{
    stage: MatterStage;
    matters: EnrichedMatter[];
    workflow: WorkflowDefinition | undefined,
    contacts: Contact[],
    users: User[],
    onViewDetails: (id: string) => void;
}> = ({ stage, matters, workflow, contacts, users, onViewDetails }) => {
    return (
        // MOBILE VERTICAL-SCROLL FIX: h-full + min-h-0 bound the column to
        // the board's height, so the flex-grow overflow-y-auto card list
        // actually scrolls — the bottom-most card in every column is now
        // reachable on the phone viewport (drag-and-drop still targets the
        // scrollable droppable itself, and the header stays pinned).
        <div className="flex flex-col h-full min-h-0 w-80 flex-shrink-0 bg-slate-100 dark:bg-zinc-800 rounded-lg p-2">
            <div className="p-3 mb-2 border-b-2 border-slate-300 dark:border-slate-700 flex-shrink-0">
                <h4 className="font-bold text-lg text-slate-800 dark:text-white flex justify-between items-center">
                    {stage}
                    <span className="text-sm font-semibold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-full px-2 py-0.5">{matters.length}</span>
                </h4>
            </div>
            <Droppable droppableId={stage}>
                {(provided, snapshot) => (
                    <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`flex-grow overflow-y-auto px-1 min-h-[100px] min-w-0 transition-colors ${snapshot.isDraggingOver ? 'bg-primary-100 dark:bg-primary-900/40' : ''}`}
                    >
                        {matters.map((matter, index) => (
                            <MatterCard key={matter.id} matter={matter} index={index} workflow={workflow} contacts={contacts} users={users} onViewDetails={onViewDetails} />
                        ))}
                        {provided.placeholder}
                    </div>
                )}
            </Droppable>
        </div>
    );
};

interface MatterBoardViewProps {
    matters: EnrichedMatter[];
    workflows: WorkflowDefinition[];
    contacts: Contact[];
    users: User[];
    onUpdateStage: (matterId: string, newStage: string) => void;
    onViewDetails: (id: string) => void;
    openModal: (type: ModalType, id?: string | null, context?: any) => void;
}

const MatterBoardView: React.FC<MatterBoardViewProps> = ({ matters, workflows, contacts, onUpdateStage, onViewDetails, users, openModal }) => {
    const terminology = useTerminology();

    // Determine primary workflow
    const dominantType = matters.length > 0 ? matters[0].type : workflows[0]?.type;
    const activeWorkflow = workflows.find(w => w.type === dominantType);

    const onDragEnd = (result: DropResult) => {
        const { source, destination, draggableId } = result;
        if (!destination) return;
        if (source.droppableId === destination.droppableId) return;

        const newStage = destination.droppableId;
        const matter = matters.find(m => m.id === draggableId);

        // Automation Check
        if (matter) {
            const subCat = matter.subCategory;
            // Check if there are checklist templates associated with this stage in the workflow
            const suggestions = activeWorkflow?.subCategories?.[subCat || '']?.suggestions?.[newStage]
                || activeWorkflow?.default.suggestions?.[newStage];

            if (suggestions?.checklistTemplateIds && suggestions.checklistTemplateIds.length > 0) {
                openModal('stageChecklist', matter.id, { stage: newStage, workflow: activeWorkflow });
            }
        }

        onUpdateStage(draggableId, newStage);
    };

    const stages = useMemo(() => {
        const uniqueStages = new Set<string>();
        if (activeWorkflow?.default?.stages) {
            activeWorkflow.default.stages.forEach(s => uniqueStages.add(s));
        }
        matters.forEach(m => {
            if (m.stage) uniqueStages.add(m.stage);
        });
        return Array.from(uniqueStages);
    }, [activeWorkflow, matters]);

    const mattersByStage = useMemo(() => {
        const grouped: { [key: string]: EnrichedMatter[] } = {};
        stages.forEach(stage => {
            grouped[stage] = [];
        });

        matters.forEach(matter => {
            if (grouped[matter.stage]) {
                grouped[matter.stage].push(matter);
            } else {
                if (!grouped['Other']) grouped['Other'] = [];
                grouped['Other'].push(matter);
            }
        });
        return grouped;
    }, [stages, matters]);

    // Display ALL stages including 'Other' — previously the logic was:
    //   Object.keys(mattersByStage['Other']?.length ? { ...mattersByStage, 'Other': [] } : mattersByStage)
    // which CLEARED the 'Other' array if it had items, hiding matters with
    // off-workflow stages. Now we just show all stages as-is.
    const displayStages = Object.keys(mattersByStage);

    return (
        <div className="flex flex-col h-full min-h-0 p-4 sm:p-6 lg:p-8 pb-0">
            {/* SIMPLIFY FIX: the board's internal header (title + "New" button)
                was removed — MatterList's sticky header directly above it already
                provides the title, view toggle, New button, filters and search.
                Users previously saw "Matters / New" stacked twice. */}
            <DragDropContext onDragEnd={onDragEnd}>
                {/* MOBILE VERTICAL-SCROLL FIX (owner brief 2026-12-16 §3):
                    the board is HEIGHT-BOUNDED end to end — the outer wrapper
                    is min-h-0, the ScrollArrows scroller is flex-1 min-h-0,
                    and each column is h-full with its own overflow-y-auto.
                    Horizontal swipes still page between columns, but vertical
                    panning now scrolls INSIDE a column all the way down to
                    the last card (Intake → Drafting → Review → Execution →
                    Closed → Mention) instead of being clipped by the parent's
                    overflow-hidden. */}
                <ScrollArrows className="items-stretch flex-1 min-h-0 w-full" innerClassName="min-h-0 flex-1">
                    <div className="flex gap-4 pb-4 h-full min-h-0">
                        {displayStages.map(stage => (
                            <MatterColumn
                                key={stage}
                                stage={stage}
                                matters={mattersByStage[stage] || []}
                                workflow={activeWorkflow}
                                contacts={contacts}
                                users={users}
                                onViewDetails={onViewDetails}
                            />
                        ))}
                    </div>
                </ScrollArrows>
            </DragDropContext>
        </div>
    );
};

export default MatterBoardView;
