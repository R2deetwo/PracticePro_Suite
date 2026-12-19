
import React, { useState, useEffect, useRef } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useUI } from '../../contexts/UIContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useExecutionState } from '../../contexts/ExecutionContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useFinanceState } from '../../contexts/FinanceContext';
import { useDataActions } from '../../contexts/DataContext';
import { useAuth } from '../../contexts/AuthContext';
import { useIsProperty, useProduct } from '../../contexts/ProductContext';
import { ModalType } from '../../types';
import { DismissIcon } from '../../constants';
import { expandRecurringEvents, parseDateString, computeAtriumVirtualEvents } from '../../utils/calendarUtils';
import { dismissVirtualEvent } from '../../utils/virtualEventDismissals';
// Vox provenance round (owner spec 2026-12-03): one-click Create Matter from
// an unlinked court event — prefill + link-back, same contract as ModalLayer.
import { matterPrefillFromEvent } from '../../utils/courtEventLabels';

// Import forms directly
import { MatterForm } from '../forms/MatterForm';
import { DocumentForm } from '../forms/DocumentForm';
import TaskForm from '../forms/TaskForm';
import ContactForm from '../forms/ContactForm';
import { EventForm } from '../forms/EventForm';
import TaskDetailModal from './TaskDetailModal';
import WorkflowForm from '../forms/WorkflowForm';
import ChecklistTemplateForm from '../forms/ChecklistTemplateForm';
import PropertyForm from '../forms/PropertyForm';
import { PropertyOwnerPicker } from './PropertyOwnerPicker';
import { InvoiceForm } from '../forms/InvoiceForm';
import CollectRentModal from './CollectRentModal';
import NotebookForm from '../forms/NotebookForm';
import TimeEntryForm from '../forms/TimeEntryForm';
import ExpenseForm from '../forms/ExpenseForm';
import FeedbackForm from '../forms/FeedbackForm';
import FirmDetailsForm from '../forms/FirmDetailsForm';
import UserForm from '../forms/UserForm';
import BankAccountForm from '../forms/BankAccountForm';
// Additional dockable forms / modals
import { EventDetailModal } from '../details/EventDetailModal';
import { ShareDocumentModal } from './ShareDocumentModal';
import { SignDocumentModal } from './SignDocumentModal';
import { DocumentComparisonModal } from './DocumentComparisonModal';
import BatchUploadModal from './BatchUploadModal';
import ComposeEmailModal from './ComposeEmailModal';
import MergeContactModal from './MergeContactModal';
import CloseMatterModal from './CloseMatterModal';
import ArchiveMatterModal from './ArchiveMatterModal';
import LinkContactModal from './LinkContactModal';
import { LinkMatterToContactForm } from '../forms/LinkMatterToContactForm';
import { BulkEditPropertyModal } from './BulkEditPropertyModal';
import AssignUsersForm from '../forms/AssignUsersForm';
import NewChannelForm from '../forms/NewChannelForm';
import NewDirectMessageForm from '../forms/NewDirectMessageForm';
import { SaveToNoteForm } from '../forms/SaveToNoteForm';
import NotePageForm from '../forms/NotePageForm';
import RequestFinancialDocumentForm from '../forms/RequestFinancialDocumentForm';
import { StageChecklistForm } from '../forms/StageChecklistForm';
import ExternalCounselInviteForm from '../forms/ExternalCounselInviteForm';
import UpgradeModal from './UpgradeModal';

import { Z_CLASS } from '../../overlays/constants';
import { useOverlayBehavior } from '../../overlays/primitives/useOverlayBehavior';
export const DockedModal: React.FC = () => {
  const { dockedModalType, modalContext, editingId, closeModal, getModalTitle, navigateTo, openModal, setHighlightTarget, addToast } = useUI();
  const { matterState } = useMatterState();
  const { executionState, executionActions } = useExecutionState();
  const { documentState } = useDocumentState();
  const { coreState, isDataLoaded } = useCoreState();
  const { financeState } = useFinanceState();
  const dataHandlers = useDataActions();
  const { currentUser, appMode, bearerToken } = useAuth();
  const isProperty = useIsProperty();
  // Calendar round: virtual events render for every property-featured product
  // (Atrium AND Komplete/unified) — the modal resolution must match that gate.
  const { hasPropertyFeatures } = useProduct();
  // TASK 64 — dedicated bank-account writer (mirrors ModalManager; see the
  // fuller rationale there and on convex manageBankAccount).
  const manageBankAccountMutation = useMutation(api.myFunctions.manageBankAccount);
  const handleBankAccountOp = async (op: 'add' | 'update' | 'setDefault' | 'delete', account: any): Promise<boolean> => {
    try {
      const res = await manageBankAccountMutation({
        op,
        account,
        userEmail: currentUser?.email,
        sessionToken: (bearerToken ?? undefined),
      });
      if (op === 'add') {
        addToast(
          res.count === 1
            ? 'Bank account saved. You can add MULTIPLE accounts — e.g. an Operating account for general income, and a Trust/Client account for funds held on behalf of clients. Use “Add Bank Account” again to set up another.'
            : `Bank account saved — you now have ${res.count} accounts. Set a default for invoice payments and collections, or add more for different purposes (Trust, Operating).`,
          { type: 'success', duration: 8000 }
        );
      } else if (op === 'delete') {
        addToast('Bank account removed.', { type: 'success' });
      } else if (op === 'setDefault') {
        addToast('Default account updated.', { type: 'success' });
      }
      closeModal();
      return true;
    } catch (e: any) {
      console.error('[DockedModal] manageBankAccount failed:', e);
      addToast(
        e?.message?.includes('required')
          ? e.message
          : 'Could not save the bank account — nothing was lost. Please try again in a moment.',
        { type: 'error', duration: 6000 }
      );
      return false;
    }
  };
  
  const [isVisible, setIsVisible] = useState(false);
  const [shouldRender, setShouldRender] = useState(false);
  // Track selected contact for PropertyForm (which requires a contact first)
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);

  useEffect(() => {
    if (dockedModalType) {
      setShouldRender(true);
      setSelectedContactId(null); // Reset on modal open
      requestAnimationFrame(() => {
        setIsVisible(true);
      });
    } else {
      setIsVisible(false);
      const timer = setTimeout(() => {
        setShouldRender(false);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [dockedModalType]);

  // ─── Esc key handler ─────────────────────────────────────────────────
  // Close the docked modal when Escape is pressed — VIA THE SHARED ESCAPE
  // STACK (interaction audit D3/D9/D10), so a nested gate/receipt above the
  // dock closes by itself and this handler stays inert until it is topmost.
  // The docked panel is ALSO under the shared behaviour contract now: body
  // scroll lock (the page used to scroll behind the drawer on touch) and a
  // focus trap (Tab used to escape into the dimmed page).
  const dockedPanelRef = useRef<HTMLDivElement>(null);
  useOverlayBehavior({ isOpen: !!dockedModalType, onClose: () => closeModal(), panelRef: dockedPanelRef });

  if (!shouldRender) return null;
  
  let content: React.ReactNode = null;
  let title = dockedModalType ? getModalTitle(dockedModalType as ModalType) : '';
  
  // Common props for forms
  if (dockedModalType) {
    switch(dockedModalType) {
      case 'newMatter':
      case 'editMatter': {
        const matter = matterState.matters.find(m => m.id === editingId);
        // Vox provenance round (owner spec 2026-12-03): a matter created from
        // an unlinked calendar event links BACK to that event automatically.
        // Non-blocking: the matter is saved either way.
        const handleAddMatterWithLinkBack = async (matterData: any, clientToCreate: any) => {
          const res = await dataHandlers.onAddMatter(matterData, clientToCreate);
          const newMatter = res as any;
          const linkBackToEventId = modalContext?.linkBackToEventId;
          if (newMatter?.id && linkBackToEventId) {
            try {
              const sourceEvent = executionState.events.find((e: any) => e.id === linkBackToEventId);
              if (sourceEvent) {
                await dataHandlers.updateItem('events', {
                  ...sourceEvent,
                  matterId: newMatter.id,
                  matterTitle: newMatter.title || matterData?.title,
                  updatedAt: new Date().toISOString(),
                }, 'Matter Link');
                addToast(`Matter linked back to the calendar event — "${newMatter.title || matterData?.title}".`, { type: 'success' });
              }
            } catch (linkErr: any) {
              console.warn('[DockedModal] event link-back failed (matter is saved):', linkErr?.message || linkErr);
            }
          }
          return res;
        };
        content = (
          <MatterForm
            matters={matterState.matters} users={coreState.users} contacts={matterState.contacts} workflows={executionState.workflows}
            onAddMatter={modalContext?.linkBackToEventId ? handleAddMatterWithLinkBack : dataHandlers.onAddMatter} onUpdateMatter={dataHandlers.handleUpdateMatter}
            onClose={closeModal} matterToEdit={matter} currentUser={currentUser!} appMode={appMode}
            handleAddWorkflow={executionActions.handleAddWorkflow} handleAddWorkflowSubCategory={() => {}}
            onNavigate={navigateTo} initialContext={modalContext}
            openModal={openModal} 
            isCompact={true}
          />
        );
        break;
      }
      case 'newDocument':
      case 'editDocument':
      case 'newDraft': {
        // V4 (V-DOC-4): ctx.documentId = DraftPro editing an EXISTING vault
        // document — update it (versioned), never duplicate it.
        const doc = documentState.documents.find(d => d.id === editingId || (modalContext?.documentId && d.id === modalContext.documentId));
        let ctx = modalContext;
        if (dockedModalType === 'newDraft' && (modalContext?.fields || modalContext)) {
           const aiFields = modalContext.fields || modalContext;
           ctx = {
             ...modalContext,
             draftTitle: aiFields.title || aiFields.draftTitle || 'New Draft',
             draftContent: aiFields.content || aiFields.body || aiFields.draftContent || ''
           };
        }

        content = <DocumentForm 
          documents={documentState.documents} matters={matterState.matters} contacts={matterState.contacts} documentCategories={coreState.documentCategories} documentTemplates={coreState.documentTemplates} documentTemplateCategories={coreState.documentTemplateCategories} firmDetails={coreState.firmDetails} 
          onAddDocument={dataHandlers.handleAddDocumentAndAnalyze} onUpdateDocument={(d) => dataHandlers.updateItem('documents', d, d.title)} onClose={closeModal} documentToEdit={doc} currentUser={currentUser!} onNavigate={navigateTo} initialContext={ctx} 
          isCompact={true}
        />;
        break;
      }
      case 'viewTask': {
         const task = executionState.tasks.find(t => t.id === editingId);
         if (task && currentUser) {
           content = <TaskDetailModal
            task={task}
            users={coreState.users}
            matters={matterState.matters}
            documents={documentState.documents}
            onEdit={() => {
              openModal('newTask', task.id, modalContext);
            }}
            onDelete={() => {
               dataHandlers.deleteItem('tasks', task.id, task.title);
               closeModal();
            }}
            onUpdateTask={(t) => dataHandlers.updateItem('tasks', t, t.title)}
            onViewInTasks={(id, color) => { closeModal(); }}
            currentUser={currentUser}
            onNavigateToMatter={(mId) => { closeModal(); navigateTo('matterDetail', mId); }}
            openedFrom={modalContext?.openedFrom}
          />;
         }
         break;
      }
      case 'newTask':
      case 'editTask': {
         const taskToEdit = editingId ? executionState.tasks.find(t => t.id === editingId) : undefined;
         if (taskToEdit) title = 'Edit Task'; 

         content = <TaskForm 
          matters={matterState.matters} 
          tasks={executionState.tasks} 
          users={coreState.users} 
          documents={documentState.documents} 
          checklistTemplates={coreState.checklistTemplates} 
          onAddTask={dataHandlers.handleAddTask} 
          onUpdateTask={(t) => dataHandlers.updateItem('tasks', t, t.title)}
          onClose={closeModal} 
          initialContext={modalContext} 
          currentUser={currentUser!} 
          appMode={appMode} 
          isCompact={true}
          taskToEdit={taskToEdit}
        />;
        break;
      }
      case 'newContact':
      case 'editContact': {
        const contact = matterState.contacts.find(c => c.id === editingId);
        content = <ContactForm 
          onAddContact={dataHandlers.handleAddContact} onUpdateContact={dataHandlers.handleUpdateContact} onClose={closeModal} contactToEdit={contact} contactCategories={coreState.contactCategories} initialContext={modalContext?.fields || modalContext} 
          isCompact={true}
        />;
        break;
      }
      case 'newEvent':
      case 'editEvent': {
        const event = executionState.events.find(e => e.id === editingId);
        content = <EventForm 
          matters={matterState.matters} users={coreState.users} appMode={appMode} eventTypes={coreState.eventTypes} onSave={(e) => dataHandlers.addItem('events', e, e.title)} onUpdateEvent={(e) => dataHandlers.updateItem('events', e, e.title)} onClose={closeModal} onNavigate={navigateTo} currentUser={currentUser!} eventToEdit={event} initialContext={modalContext?.fields || modalContext} 
          isCompact={true}
        />;
        break;
      }
      case 'newWorkflow':
      case 'editWorkflow': {
         const wf = executionState.workflows.find(w => w.id === editingId);
         content = <WorkflowForm 
          onAddWorkflow={(w) => dataHandlers.handleAddWorkflow(w)} 
          onUpdateWorkflow={dataHandlers.handleUpdateWorkflow} 
          onDelete={() => { /* Handle delete workflow */ }} 
          onClose={closeModal} 
          workflowToEdit={wf} 
          workflows={executionState.workflows} 
          context={modalContext} 
         />;
         break;
      }
      case 'newChecklistTemplate':
      case 'editChecklistTemplate': {
         const ct = coreState.checklistTemplates.find(t => t.id === editingId);
         content = <ChecklistTemplateForm 
          onAddTemplate={(t) => dataHandlers.addItem('checklistTemplates', t, t.name)} 
          onUpdateTemplate={(t) => dataHandlers.updateItem('checklistTemplates', t, t.name)} 
          onDelete={() => dataHandlers.deleteItem('checklistTemplates', editingId!, 'Checklist Template')} 
          onClose={closeModal} 
          templateToEdit={ct} 
          workflows={executionState.workflows} 
         />;
         break;
      }
      // ─── PROPERTY FORMS ───────────────────────────────────────────────
      case 'newProperty':
      case 'editProperty': {
        const contactId = selectedContactId || editingId || modalContext?.contactId;
        const contact = matterState.contacts.find(c => c.id === contactId);
        const propertyId = dockedModalType === 'editProperty' ? (editingId as string) : undefined;
        const propertyToEdit = coreState.properties.find(p => p.id === propertyId) || 
                   (contact?.properties || []).find(p => p.id === propertyId);

        if (contact) {
          content = <PropertyForm
            contact={contact}
            propertyToEdit={propertyToEdit}
            activeUnitId={modalContext?.activeUnitId}
            onSave={dataHandlers.onUpdateContactProperties}
            onClose={closeModal}
          />;
        } else {
          // Show shared contact selector first — property requires an owner.
          // (Round-4 dedupe: one picker component for DockedModal + ModalManager.)
          content = (
            <PropertyOwnerPicker
              contacts={matterState.contacts}
              onSelect={setSelectedContactId}
              onCreateNew={() => {
                closeModal();
                openModal('newContact', null, { returnTo: 'newProperty', openedByAloa: true });
              }}
              isCompact
            />
          );
        }
        break;
      }
      case 'collectRent': {
        const propertyId = editingId;
        const property = coreState.properties.find(p => p.id === propertyId) || 
                matterState.contacts.flatMap(c => c.properties || []).find(p => p.id === propertyId);
        if (property) {
          content = <CollectRentModal property={property} onClose={closeModal} />;
        } else {
          content = (
            <div className="text-center p-10 flex flex-col items-center justify-center h-full">
              <p className="text-dim-500 mb-4">Property not found for rent collection.</p>
              <button onClick={() => closeModal()} className="px-4 py-2 bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg">Close</button>
            </div>
          );
        }
        break;
      }
      // ─── INVOICE FORMS ────────────────────────────────────────────────
      case 'newInvoice':
      case 'editInvoice': {
        const invoice = (financeState.invoices || []).find(i => i.id === editingId);
        const clients = (matterState.contacts || []).filter(c => c.category === 'Client');
        const bankAccounts = coreState.firmDetails?.bankAccounts || [];
        content = <InvoiceForm 
          clients={clients} 
          matters={matterState.matters || []} 
          bankAccounts={bankAccounts} 
          invoiceToEdit={invoice} 
          onAddInvoice={(inv) => dataHandlers.addItem('invoices', inv, inv.invoiceNumber)} 
          onUpdateInvoice={(inv) => dataHandlers.updateItem('invoices', inv, inv.invoiceNumber)} 
          onClose={closeModal}
        />;
        break;
      }
      // ─── FINANCIAL FORMS ──────────────────────────────────────────────
      case 'newTimeEntry':
      case 'editTimeEntry': {
        const entry = financeState.timeEntries.find(t => t.id === editingId);
        const matterId = editingId || modalContext;
        const matter = matterState.matters.find(m => m.id === (entry ? entry.matterId : matterId));
        if (matter) {
          content = <TimeEntryForm 
            matter={matter} 
            timeEntryToEdit={entry} 
            onAddTimeEntry={(t) => dataHandlers.addItem('timeEntries', t, 'Time Entry')} 
            onUpdateTimeEntry={(t) => dataHandlers.updateItem('timeEntries', t, 'Time Entry')} 
            onClose={closeModal} 
          />;
        } else {
          content = (
            <div className="text-center p-10 flex flex-col items-center justify-center h-full">
              <p className="text-dim-500 mb-4">Select a matter to log time against.</p>
              <button onClick={() => closeModal()} className="px-4 py-2 bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg">Close</button>
            </div>
          );
        }
        break;
      }
      case 'newExpense':
      case 'editExpense': {
        const exp = financeState.expenses.find(e => e.id === editingId);
        const expMatterId = editingId || modalContext;
        const expMatter = matterState.matters.find(m => m.id === (exp ? exp.matterId : expMatterId));
        if (expMatter) {
          content = <ExpenseForm 
            matter={expMatter} 
            expenseToEdit={exp} 
            onAddExpense={(e) => dataHandlers.addItem('expenses', e, 'Expense')} 
            onUpdateExpense={(e) => dataHandlers.updateItem('expenses', e, 'Expense')} 
            onClose={closeModal} 
          />;
        } else {
          content = (
            <div className="text-center p-10 flex flex-col items-center justify-center h-full">
              <p className="text-dim-500 mb-4">Select a matter to record an expense.</p>
              <button onClick={() => closeModal()} className="px-4 py-2 bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg">Close</button>
            </div>
          );
        }
        break;
      }
      // ─── NOTEBOOK FORMS ──────────────────────────────────────────────
      case 'newNotebook':
      case 'editNotebook': {
        const nb = coreState.noteNotebooks.find(n => n.id === editingId);
        content = <NotebookForm 
          notebookToEdit={nb} 
          onAdd={(n) => dataHandlers.addItem('noteNotebooks', n, n.name)} 
          onUpdate={(n) => dataHandlers.updateItem('noteNotebooks', n, n.name)} 
          onClose={closeModal} 
          currentUser={currentUser!} 
          appMode={appMode} 
        />;
        break;
      }
      // ─── SETTINGS FORMS ──────────────────────────────────────────────
      case 'editFirmDetails': {
        content = <FirmDetailsForm 
          firmDetails={coreState.firmDetails} 
          onUpdateFirmDetails={dataHandlers.handleUpdateFirmDetails} 
          onClose={closeModal} 
        />;
        break;
      }
      case 'newUser':
      case 'editUser': {
        const userToEdit = coreState.users.find(u => u.id === editingId);
        content = <UserForm 
          userToEdit={userToEdit} 
          onAddUser={(u) => dataHandlers.addItem('users', u, u.name)} 
          onUpdateUser={(u) => dataHandlers.handleUpdateUser(u.id, u)} 
          onClose={closeModal} 
        />;
        break;
      }
      case 'newBankAccount':
      case 'editBankAccount': {
        const bankAccounts = coreState.firmDetails?.bankAccounts || [];
        const account = bankAccounts.find(a => a.id === editingId);
        content = <BankAccountForm
          accountToEdit={account}
          onAddAccount={async (a) => {
            // TASK 64: dedicated mutation with honest success/error toasts
            // (replaces the unconditional success setTimeout + full-firmDetails
            // spread that could silently lose the account).
            const ok = await handleBankAccountOp('add', a);
            if (ok) navigateTo('settings', null, { settingsTargetId: 'firm-details' });
          }}
          onUpdateAccount={async (a) => { await handleBankAccountOp('update', a); }}
          onSetDefault={async (id) => { await handleBankAccountOp('setDefault', { id }); }}
          onDelete={async (id) => { await handleBankAccountOp('delete', { id }); }}
          onClose={closeModal}
        />;
        break;
      }
      case 'feedback': {
        content = <FeedbackForm />;
        break;
      }
      // ─── EVENT DETAIL (mini calendar / calendar event click) ─────────
      case 'viewEvent': {
        let event: any = executionState.events.find((e: any) => e.id === editingId);

        // BUG FIX (calendar round): virtual Atrium auto-events are generated
        // at render time and are NOT in executionState.events — clicking one
        // fell through to the '_'-split branch (virtual ids contain
        // underscores), found nothing, and opened a BLANK modal. Resolve from
        // live property data instead.
        if (!event && hasPropertyFeatures && typeof editingId === 'string' && editingId.startsWith('virtual_')) {
          const virtuals = computeAtriumVirtualEvents(coreState.properties || []);
          event = virtuals.find((v: any) => v.id === editingId);
          if (!event) {
            // Recurring rent-due instance — the original id itself contains
            // underscores, so match by prefix.
            const original = virtuals.find((v: any) => v.recurrence && editingId.startsWith(`${v.id}_`));
            if (original) {
              const dateInstanceStr = modalContext?.instanceDate || editingId.slice(original.id.length + 1);
              const instanceDate = parseDateString(dateInstanceStr);
              const endDateLimit = new Date(instanceDate);
              endDateLimit.setDate(endDateLimit.getDate() + 1);
              const instances = expandRecurringEvents([original], instanceDate, endDateLimit);
              event = instances.find((inst: any) => inst.id === editingId);
            }
          }
        }

        // Handle recurring instances that aren't in the main array
        if (!event && editingId?.includes('_')) {
          const [originalId] = editingId.split('_');
          const originalEvent = executionState.events.find((e: any) => e.id === originalId);
          if (originalEvent && (originalEvent as any).recurrence) {
            // BUG FIX (calendar round): parseDateString parses 'YYYY-MM-DD' as
            // LOCAL midnight (new Date() parsed it as UTC midnight — east of
            // UTC the window started at 01:00 and the modal opened blank).
            const dateInstanceStr = modalContext?.instanceDate || editingId.split('_')[1];
            const instanceDate = parseDateString(dateInstanceStr);
            const endDateLimit = new Date(instanceDate);
            endDateLimit.setDate(endDateLimit.getDate() + 1);
            const instances = expandRecurringEvents([originalEvent], instanceDate, endDateLimit);
            event = instances.find((inst: any) => inst.id === editingId);
          }
        }

        if (event && currentUser) {
          // Auto-generated lease/rent events are read-only views over property
          // data — Edit/Delete would write phantom rows to the events table.
          const isVirtualEvent = (event as any).source === 'atrium_auto';
          content = <EventDetailModal
            event={event}
            readOnly={isVirtualEvent}
            isRecurringVirtual={isVirtualEvent && !!(event as any).recurrence}
            // HIDE auto-generated reminders (owner brief 2026-11-24) —
            // anchored dismissal; renewed leases re-surface their reminders.
            onDismissVirtual={isVirtualEvent ? () => {
              closeModal();
              setTimeout(() => openModal('deleteConfirmation', null, {
                title: (event as any).recurrence ? 'Hide rent series?' : 'Hide lease reminder?',
                message: (event as any).recurrence
                  ? 'This reminder is generated from the tenancy on the property record. Hiding it removes the whole rent-due series from your calendar — rent still tracks in the ledger. Renew or edit the lease and the series re-appears with the new dates. Continue?'
                  : 'This reminder is generated from the lease on the property record — it is not a deletable event. Hiding it removes just this reminder from your calendar. Renew or edit the lease and the reminder re-appears with the new dates. Continue?',
                onConfirm: () => {
                  dismissVirtualEvent(event as any);
                  closeModal();
                  addToast('Hidden from your calendar — it returns automatically if the lease changes.', { type: 'success' });
                },
                confirmText: (event as any).recurrence ? 'Hide Series' : 'Hide Reminder',
                confirmButtonClass: 'bg-slate-700 hover:bg-slate-800'
              }), 100);
            } : undefined}
            matters={matterState.matters}
            users={coreState.users}
            eventTypes={coreState.eventTypes}
            onEdit={() => {
              closeModal();
              setTimeout(() => openModal('editEvent', event.id, { ...modalContext, openedByAloa: true }), 100);
            }}
            onDelete={() => {
              closeModal();
              setTimeout(() => openModal('deleteConfirmation', null, {
                title: 'Delete Event?',
                message: "Are you sure you want to permanently delete this event?",
                onConfirm: () => {
                  dataHandlers.deleteItem('events', event.originalId || event.id, event.title);
                  closeModal();
                },
                confirmText: 'Delete Event',
                confirmButtonClass: 'bg-red-600 hover:bg-red-700'
              }), 100);
            }}
            onAssign={() => {
              closeModal();
              setTimeout(() => openModal('editEvent', event.id, { ...modalContext, openedByAloa: true }), 100);
            }}
            onNavigateToMatter={(mId: string) => {
              closeModal();
              setTimeout(() => {
                setHighlightTarget({ view: 'matterDetail', filter: { id: event.id }, color: 'blue' });
                navigateTo('matterDetail', mId, { initialTab: 'schedule_tasks' });
              }, 50);
            }}
            onNavigateToCalendar={(date: string, eventId: string) => {
              setHighlightTarget({ view: 'calendar', filter: { id: eventId }, color: 'red' });
              closeModal();
              navigateTo('calendar', null, { date });
            }}
            // Vox provenance round (owner spec 2026-12-03): one-click Create
            // Matter for an event dictated before a matter file was opened —
            // pre-populated from the event, linked back after creation.
            onCreateMatter={(ev: any) => {
              const prefill = matterPrefillFromEvent(ev);
              closeModal();
              setTimeout(() => openModal('newMatter', null, {
                title: prefill.title,
                matterType: prefill.matterType,
                newClientName: prefill.newClientName,
                court: prefill.court,
                judicialDivision: prefill.judicialDivision,
                // ROUND 49: hearing date → Next Adjourned / Hearing Date
                // (editable), and the extracted party names seed the two
                // party lists on the nomenclature-appropriate sides.
                nextAdjournedDate: prefill.nextAdjournedDate,
                claimantNames: prefill.claimantNames,
                defendantNames: prefill.defendantNames,
                fromEvent: {
                  title: prefill.sourceEventTitle,
                  description: prefill.description,
                },
                linkBackToEventId: prefill.linkBackToEventId,
              }), 100);
            }}
            openedFrom={modalContext?.openedFrom}
          />;
        } else {
          content = (
            <div className="text-center p-10 flex flex-col items-center justify-center h-full">
              <p className="text-slate-500 mb-4">Event not found.</p>
              <button onClick={() => closeModal()} className="px-4 py-2 bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg">Close</button>
            </div>
          );
        }
        break;
      }
      // ─── MATTER LIFECYCLE ────────────────────────────────────────────
      case 'closeMatter': {
        const matter = matterState.matters.find(m => m.id === editingId);
        if (matter) {
          // V3 (V-MATTER-3): the validated lifecycle mutation — the legacy
          // copy set STAGE 'Closed' (the status/stage conflation) and
          // silently discarded the closing note.
          const unbilledTime = financeState.timeEntries.filter(t => t.matterId === matter.id && t.billable && !t.billedInInvoiceId);
          const unbilledExpenses = financeState.expenses.filter(e => e.matterId === matter.id && e.isBillable && !e.billedInInvoiceId);
          content = <CloseMatterModal matter={matter} unbilledTime={unbilledTime} unbilledExpenses={unbilledExpenses} onConfirm={async (id, note) => {
            try {
              await dataHandlers.handleCloseMatter(id, note);
              closeModal();
            } catch { /* toast already shown; keep the modal open to retry */ }
          }} onClose={closeModal} />;
        }
        break;
      }
      case 'archiveMatter': {
        const matter = matterState.matters.find(m => m.id === editingId);
        if (matter) content = <ArchiveMatterModal matter={matter} onConfirm={async (id) => {
          try {
            await dataHandlers.archiveItem('matters', id, matter.title, matter);
            closeModal();
          } catch { /* toast already shown; keep the modal open to retry */ }
        }} onClose={closeModal} />;
        break;
      }
      case 'mergeContact': {
        const contact = matterState.contacts.find(c => c.id === editingId);
        if (contact) {
          content = <MergeContactModal sourceContact={contact} allContacts={matterState.contacts} onConfirm={dataHandlers.handleMergeContacts} onClose={closeModal} />;
        }
        break;
      }
      case 'linkContactToMatter': {
        const matter = matterState.matters.find(m => m.id === editingId);
        if (matter) content = <LinkContactModal matter={matter} allContacts={matterState.contacts} onSave={dataHandlers.handleLinkContactToMatter} onClose={closeModal} />;
        break;
      }
      case 'linkMatterToContact': {
        const contact = matterState.contacts.find(c => c.id === editingId);
        if (contact) {
          content = <LinkMatterToContactForm contact={contact} matters={matterState.matters} onSave={dataHandlers.handleLinkMatterToContact} onClose={closeModal} />;
        }
        break;
      }
      case 'assignUsers': {
        // V3 (V-MATTER-15): bulk context support (see ModalManager twin).
        const item = modalContext?.item;
        const itemType = modalContext?.itemType || 'Matter';
        const itemTitle = modalContext?.itemTitle || 'Item';
        const bulkMatterIds: string[] = Array.isArray(modalContext?.matterIds) ? modalContext.matterIds : [];
        if (bulkMatterIds.length > 0) {
          const bulkMatters = matterState.matters.filter(m => bulkMatterIds.includes(m.id));
          const handleBulkAssign = async (_itemId: string, userIds: string[]) => {
            try {
              await dataHandlers.handleBulkAssignMatters(bulkMatterIds, userIds);
              closeModal();
            } catch { /* toast already shown; keep open */ }
          };
          content = <AssignUsersForm item={{ id: 'bulk', assignedUsers: [] }} itemType="Matter" itemTitle={`${bulkMatterIds.length} matters`} users={coreState.users} onUpdate={handleBulkAssign} onClose={closeModal} bulkMatterTitles={bulkMatters.map(m => m.title)} />;
        } else if (item) {
          const handleAssign = (itemId: string, userIds: string[]) => {
            if (itemType === 'Matter') {
              const matter = matterState.matters.find(m => m.id === itemId);
              if (matter) dataHandlers.handleUpdateMatter({ ...matter, assignedUsers: userIds });
            } else if (itemType === 'Event') {
              const event = executionState.events.find(e => e.id === itemId);
              if (event) dataHandlers.updateItem('events', { ...event, assignedUsers: userIds }, event.title);
            }
            closeModal();
          };
          content = <AssignUsersForm item={item} itemType={itemType} itemTitle={itemTitle} users={coreState.users} onUpdate={handleAssign} onClose={closeModal} />;
        }
        break;
      }
      // ─── PROPERTY BULK EDIT ──────────────────────────────────────────
      case 'bulkEditProperty': {
        const propertyIds = modalContext?.propertyIds || [];
        content = (
          <BulkEditPropertyModal
            propertyIds={propertyIds}
            onClose={closeModal}
            onConfirm={(data) => {
              dataHandlers.handleBulkUpdateProperties(propertyIds, data);
            }}
          />
        );
        break;
      }
      // ─── DOCUMENT ACTIONS ────────────────────────────────────────────
      case 'batchUpload': {
        content = <BatchUploadModal files={modalContext?.files} context={modalContext} onClose={closeModal} />;
        break;
      }
      case 'shareDocument': {
        const doc = documentState.documents.find(d => d.id === editingId);
        if (doc) content = <ShareDocumentModal document={doc} matter={doc.matter ? matterState.matters.find(m => m.id === doc.matter?.id) : undefined} onClose={closeModal} />;
        break;
      }
      case 'signDocument': {
        const doc = documentState.documents.find(d => d.id === editingId);
        if (doc) content = <SignDocumentModal document={doc} onSign={dataHandlers.handleSignDocument} onClose={closeModal} />;
        break;
      }
      case 'compareDocuments': {
        const { document, version } = modalContext || {};
        if (document && version) content = <DocumentComparisonModal currentDocument={document} versionToCompare={version} onClose={closeModal} />;
        break;
      }
      // ─── MESSAGING ───────────────────────────────────────────────────
      case 'composeEmail': {
        content = <ComposeEmailModal onClose={closeModal} initialContext={modalContext} />;
        break;
      }
      case 'newChannel': {
        content = <NewChannelForm users={coreState.users} onCreateChannel={dataHandlers.handleCreateChannel} onClose={closeModal} />;
        break;
      }
      case 'newDirectMessage': {
        content = <NewDirectMessageForm users={coreState.users} onClose={closeModal} initialContext={modalContext} />;
        break;
      }
      // ─── NOTES ───────────────────────────────────────────────────────
      case 'newPage': {
        content = <NotePageForm onAdd={(p) => dataHandlers.addItem('notePages', p, p.title)} onClose={closeModal} initialContext={modalContext} />;
        break;
      }
      case 'saveToNote': {
        content = <SaveToNoteForm initialContent={modalContext?.content || ''} onClose={closeModal} />;
        break;
      }
      // ─── MATTER-SPECIFIC FORMS ───────────────────────────────────────
      case 'requestFinancialDocument': {
        const m = matterState.matters.find(x => x.id === editingId);
        if (m) content = <RequestFinancialDocumentForm matter={m} />;
        break;
      }
      case 'stageChecklist': {
        const m = matterState.matters.find(x => x.id === editingId);
        if (m && modalContext) content = <StageChecklistForm matter={m} stage={modalContext.stage} workflow={modalContext.workflow} checklistTemplates={coreState.checklistTemplates} onClose={closeModal} />;
        break;
      }
      case 'newExternalCounsel': {
        content = <ExternalCounselInviteForm matterId={editingId!} onInvite={dataHandlers.handleInviteExternalCounsel} onClose={closeModal} />;
        break;
      }
      // ─── PLAN UPGRADE ────────────────────────────────────────────────
      case 'upgradePlan': {
        content = <UpgradeModal
          featureName={modalContext?.featureName}
          targetPlan={modalContext?.targetPlan}
          onUpgrade={() => { closeModal(); navigateTo('settings', null, { settingsTargetId: 'subscription-management' }); }}
          onClose={closeModal}
        />;
        break;
      }
      default:
        content = (
          <div className="text-center p-10 flex flex-col items-center justify-center h-full">
             <p className="text-slate-500 mb-4">This form type ({dockedModalType}) is not yet supported in the docked panel.</p>
             <button onClick={() => closeModal()} className="px-4 py-2 bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg">Close</button>
          </div>
        );
    }
  }

  // Always render as side drawer when there's a docked modal type
  if (dockedModalType) {
    return (
      <>
        <div 
          className={`fixed inset-0 bg-black/20 sm:backdrop-blur-sm ${Z_CLASS.dockedVeil} transition-opacity duration-300 ${isVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} 
          onClick={() => closeModal()}
        />
        <div
          ref={dockedPanelRef}
          className={`
            fixed top-0 right-0 h-full w-[480px] max-w-[90vw] ${Z_CLASS.docked} flex flex-col 
            bg-white dark:bg-zinc-900/95 sm:backdrop-blur-xl shadow-2xl 
            border-l border-slate-200 dark:border-zinc-700 
            transition-transform duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]
            ${isVisible ? 'translate-x-0' : 'translate-x-full'}
          `}
        >
          <header className="flex-shrink-0 flex justify-between items-center px-4 sm:px-6 h-14 sm:h-16 border-b border-slate-200 dark:border-zinc-700/50 bg-slate-50 dark:bg-zinc-900/80">
            <div className="text-base font-bold text-slate-800 dark:text-zinc-100 truncate max-w-xs min-w-0">{title}</div>
            <button onClick={() => closeModal()} className="active-press touch-target p-2 rounded-full text-slate-400 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors flex-shrink-0">
              <DismissIcon className="w-5 h-5" />
            </button>
          </header>
          <main className="flex-grow overflow-y-auto custom-scrollbar overscroll-contain relative">
            {content}
          </main>
        </div>
      </>
    );
  }

  return null;
};
