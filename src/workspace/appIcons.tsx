/**
 * Shared app glyphs for the Modern Workspace (launcher cards + rail).
 * One map so the launcher and the rail can never drift apart visually.
 */
import React from 'react';
import {
  MattersIcon, TasksIcon, DocumentsIcon, CalendarIcon,
  ContactsIcon, BillingIcon, ReportingIcon, MessagingIcon, CogIcon,
  ResearchIcon, OfficeBuildingIcon, ArchiveIcon, HelpIcon,
} from '../constants';
import { CalendarCheck, FileText, ShieldCheck, Sparkles, Users } from 'lucide-react';
import type { WorkspaceAppId } from './appRegistry';

/**
 * WorkspaceHomeIcon (owner polish round 2026-12-16): Home previously wore
 * the same 2×2 grid glyph as the launcher's "Apps" button — on the phone
 * app bar the two sat side by side and were indistinguishable at a glance.
 * Home now carries a distinct OFFICE glyph (a two-tower office complex).
 * Deliberately NOT the single-tower OfficeBuildingIcon (that stays the
 * Properties app), and it only replaces the grid INSIDE the Modern
 * workspace surfaces — the Classic shell keeps its DashboardIcon.
 */
export const WorkspaceHomeIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 21h16.5M4.5 21V5.25A1.5 1.5 0 016 3.75h4.5a1.5 1.5 0 011.5 1.5V21M12 21V9.75a1.5 1.5 0 011.5-1.5H18a1.5 1.5 0 011.5 1.5V21M7.5 7.5h1.5m-1.5 3h1.5m-1.5 3h1.5m6-3h1.5m-1.5 3h1.5m-1.5 3h1.5" />
  </svg>
);

export const APP_ICONS: Record<WorkspaceAppId, React.ReactNode> = {
  dashboard: <WorkspaceHomeIcon />,
  matters: <MattersIcon />,
  documents: <DocumentsIcon />,
  // DraftPro (in-tab app): a distinct pen-on-page glyph so the launcher
  // never confuses it with the Documents library.
  draftpro: <FileText className="w-5 h-5" />,
  research: <ResearchIcon />,
  indexer: <Sparkles className="w-5 h-5" />,
  properties: <OfficeBuildingIcon />,
  // D2 Residents lens (owner decision 2026-12-18): the resident roster
  // wears the people glyph — it is a lens over the same people directory,
  // not a second buildings icon beside Properties.
  residents: <Users className="w-5 h-5" />,
  operations: <CalendarCheck className="w-5 h-5" />,
  tasks: <TasksIcon />,
  messaging: <MessagingIcon />,
  calendar: <CalendarIcon />,
  contacts: <ContactsIcon />,
  billing: <BillingIcon />,
  reporting: <ReportingIcon />,
  archive: <ArchiveIcon />,
  help: <HelpIcon />,
  settings: <CogIcon />,
  shortlet: <CogIcon />,
  // Sentry (2026-12-24): the ShieldCheck glyph the Sentry surfaces already
  // wear (SentryLiveOpsPanel) — the launcher card matches the product.
  sentry: <ShieldCheck className="w-5 h-5" />,
};

export const WorkspaceAppIcon: React.FC<{ id: WorkspaceAppId; className?: string }> = ({ id, className }) => (
  <span className={className} aria-hidden="true">{APP_ICONS[id]}</span>
);

export default APP_ICONS;
