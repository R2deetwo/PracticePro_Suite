/**
 * Shared app glyphs for the Modern Workspace (launcher cards + rail).
 * One map so the launcher and the rail can never drift apart visually.
 */
import React from 'react';
import {
  DashboardIcon, MattersIcon, TasksIcon, DocumentsIcon, CalendarIcon,
  ContactsIcon, BillingIcon, ReportingIcon, MessagingIcon, CogIcon,
  ResearchIcon, OfficeBuildingIcon, ArchiveIcon, HelpIcon,
} from '../constants';
import { CalendarCheck, Sparkles } from 'lucide-react';
import type { WorkspaceAppId } from './appRegistry';

export const APP_ICONS: Record<WorkspaceAppId, React.ReactNode> = {
  dashboard: <DashboardIcon />,
  matters: <MattersIcon />,
  documents: <DocumentsIcon />,
  research: <ResearchIcon />,
  indexer: <Sparkles className="w-5 h-5" />,
  properties: <OfficeBuildingIcon />,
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
};

export const WorkspaceAppIcon: React.FC<{ id: WorkspaceAppId; className?: string }> = ({ id, className }) => (
  <span className={className} aria-hidden="true">{APP_ICONS[id]}</span>
);

export default APP_ICONS;
