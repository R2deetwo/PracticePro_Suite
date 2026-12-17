/**
 * noteTemplates.ts — optional quick-start templates for the Practice Notes
 * workspace (PART E §10, 2026-12-17 rebuild).
 *
 * Templates are OPTIONAL: the new-page flow offers a picker, the blank page
 * stays the default, and nothing auto-inserts. HTML bodies are TipTap-
 * compatible StarterKit markup (h2/ul/li/p) matching what the editor emits.
 */

export interface NoteTemplate {
    id: string;
    name: string;
    /** Short one-line description shown in the picker. */
    description: string;
    /** Product contexts: 'both' | 'legal' | 'property'. */
    context: 'both' | 'legal' | 'property';
    icon: string;
    content: string;
}

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export const NOTE_TEMPLATES: NoteTemplate[] = [
    {
        id: 'research_note',
        name: 'General Research Note',
        description: 'Open-ended legal research with sources and next steps.',
        context: 'legal',
        icon: '🔍',
        content: `<h2>Research Note</h2><p><strong>Date:</strong> ${today()}</p><p><strong>Question:</strong> </p><h3>Key Authorities</h3><ul><li> </li></ul><h3>Analysis</h3><p></p><h3>Conclusion &amp; Next Steps</h3><ul><li> </li></ul>`,
    },
    {
        id: 'case_law_research',
        name: 'Case Law Research',
        description: 'Structured authority notes: facts, holding, ratio.',
        context: 'legal',
        icon: '⚖️',
        content: `<h2>Case Law Research</h2><p><strong>Case:</strong> </p><p><strong>Citation:</strong> </p><p><strong>Court:</strong> </p><p><strong>Year:</strong> </p><h3>Material Facts</h3><ul><li> </li></ul><h3>Issue</h3><p></p><h3>Holding</h3><p></p><h3>Ratio Decidendi</h3><p></p><h3>Obiter &amp; Dicta</h3><p></p><h3>Application to Our Matter</h3><p></p>`,
    },
    {
        id: 'client_meeting',
        name: 'Client Meeting Note',
        description: 'Attendance, advice given and follow-ups.',
        context: 'legal',
        icon: '🤝',
        content: `<h2>Client Meeting</h2><p><strong>Date:</strong> ${today()}</p><p><strong>Attendees:</strong> </p><p><strong>Matter:</strong> </p><h3>Summary of Discussion</h3><p></p><h3>Advice Given</h3><p></p><h3>Action Items</h3><ul><li> </li></ul>`,
    },
    {
        id: 'attendance_note',
        name: 'Attendance Note',
        description: 'Verbatim-friendly record of a meeting or call.',
        context: 'legal',
        icon: '📝',
        content: `<h2>Attendance Note</h2><p><strong>Date/Time:</strong> </p><p><strong>Location/Mode:</strong> </p><p><strong>Present:</strong> </p><h3>Record</h3><p></p><h3>Follow-up</h3><ul><li> </li></ul>`,
    },
    {
        id: 'legal_opinion',
        name: 'Legal Opinion Research',
        description: 'Opinion scaffold: questions, issues, conclusion.',
        context: 'legal',
        icon: '🧑‍⚖️',
        content: `<h2>Legal Opinion — Working Notes</h2><p><strong>For:</strong> </p><p><strong>Matter:</strong> </p><h3>Questions Presented</h3><ol><li> </li></ol><h3>Issues</h3><ul><li> </li></ul><h3>Authorities Reviewed</h3><ul><li> </li></ul><h3>Provisional Conclusion</h3><p></p>`,
    },
    {
        id: 'contract_review',
        name: 'Contract Review Notes',
        description: 'Clause-by-clause review checklist and redlines.',
        context: 'both',
        icon: '📑',
        content: `<h2>Contract Review</h2><p><strong>Document:</strong> </p><p><strong>Counterparty:</strong> </p><p><strong>Date Reviewed:</strong> ${today()}</p><h3>Key Clauses</h3><table><tbody><tr><th>Clause</th><th>Concern</th><th>Proposed Edit</th></tr><tr><td></td><td></td><td></td></tr></tbody></table><h3>Risk Summary</h3><p></p>`,
    },
    {
        id: 'property_inspection',
        name: 'Property Inspection Note',
        description: 'Unit condition, issues found, recommendations.',
        context: 'property',
        icon: '🏠',
        content: `<h2>Property Inspection</h2><p><strong>Property:</strong> </p><p><strong>Unit:</strong> </p><p><strong>Date:</strong> ${today()}</p><p><strong>Inspector:</strong> </p><h3>Condition</h3><ul><li>Exterior: </li><li>Interior: </li><li>Plumbing: </li><li>Electrical: </li></ul><h3>Issues Found</h3><ul><li> </li></ul><h3>Recommendations</h3><ul><li> </li></ul>`,
    },
    {
        id: 'firm_memo',
        name: 'Internal Firm Memo',
        description: 'To/From/Re memo for internal circulation.',
        context: 'both',
        icon: '📨',
        content: `<h2>Internal Memo</h2><p><strong>To:</strong> </p><p><strong>From:</strong> </p><p><strong>Date:</strong> ${today()}</p><p><strong>Re:</strong> </p><h3>Background</h3><p></p><h3>Position</h3><p></p><h3>Recommended Action</h3><ul><li> </li></ul>`,
    },
    {
        id: 'hearing_prep',
        name: 'Hearing Preparation',
        description: 'Appearances, issues, authorities to cite.',
        context: 'legal',
        icon: '🏛️',
        content: `<h2>Hearing Preparation</h2><p><strong>Matter:</strong> </p><p><strong>Court:</strong> </p><p><strong>Date:</strong> </p><p><strong>Appearance:</strong> </p><h3>Issues for the Court</h3><ol><li> </li></ol><h3>Authorities to Cite</h3><table><tbody><tr><th>Authority</th><th>Proposition</th></tr><tr><td></td><td></td></tr></tbody></table><h3>Process Points</h3><ul><li> </li></ul>`,
    },
    {
        id: 'compliance_checklist',
        name: 'Compliance Checklist',
        description: 'Task-list scaffold for recurring compliance work.',
        context: 'both',
        icon: '✅',
        content: `<h2>Compliance Checklist</h2><p><strong>Scope:</strong> </p><p><strong>Period:</strong> </p><ul data-type="taskList"><li data-checked="false" data-type="taskItem"><p>Filing calendar reviewed</p></li><li data-checked="false" data-type="taskItem"><p>Annual returns status confirmed</p></li><li data-checked="false" data-type="taskItem"><p>Renewals scheduled</p></li></ul><p><strong>Notes:</strong> </p>`,
    },
];

export const templatesForProduct = (isLegal: boolean, isProperty: boolean): NoteTemplate[] =>
    NOTE_TEMPLATES.filter(t =>
        t.context === 'both' ||
        (t.context === 'legal' && isLegal) ||
        (t.context === 'property' && isProperty)
    );
