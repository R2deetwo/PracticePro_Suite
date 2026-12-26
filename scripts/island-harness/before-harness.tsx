/**
 * BEFORE harness — renders the RETIRED ToastContainer + SetupProgressIndicator
 * exactly as they shipped (extracted from git HEAD into ./before/, with the
 * real contexts/stores symlinked through). Same seeding as island-harness.tsx
 * so the before/after pair is a controlled comparison.
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import '../../src/styles/foreground-overrides.css';
import { UIContext } from '../../src/contexts/UIContext';
import ToastContainer from './before/src/components/ToastContainer';
import SetupProgressIndicator from './before/src/components/SetupProgressIndicator';
import type { Toast } from '../../src/types';
import { runSetupInBackground, startProgressTask } from '../../src/utils/setupProgress';
import { publishDictation } from '../../src/utils/dictationPresence';

const params = new URLSearchParams(window.location.search);
const scenario = params.get('scenario') ?? 'success';
const theme = params.get('theme') ?? 'light';
const skin = params.get('skin') ?? 'none';

const HOLD = 600_000; // harness keeps transient feedback on screen for the screenshot
const noop = () => {};

function initialToasts(): Toast[] {
  switch (scenario) {
    case 'success':
      return [{ id: 1, message: 'Invoice successfully recorded', type: 'success', duration: HOLD }];
    case 'error':
      return [{
        id: 1,
        message: 'Export failed — 3 of 48 documents were unreadable.',
        type: 'error',
        link: { text: 'Retry export', onClick: noop },
        duration: HOLD,
      }];
    case 'warning':
      return [{ id: 1, message: 'Payment is 14 days overdue — a late fee now applies.', type: 'warning', duration: HOLD }];
    case 'mixed':
      return [
        { id: 1, message: 'Invoice successfully recorded', type: 'success', duration: HOLD },
        {
          id: 2,
          message: 'Export failed — 3 of 48 documents were unreadable.',
          type: 'error',
          link: { text: 'Retry export', onClick: noop },
          duration: HOLD,
        },
      ];
    case 'complete':
      return [{ id: 1, message: 'Document saved', type: 'success', duration: HOLD }];
    default:
      return [];
  }
}

function seedStores(): void {
  switch (scenario) {
    case 'progress': {
      const h = startProgressTask('export', 'Exporting documents', noop);
      h.update(82, 128);
      break;
    }
    case 'indeterminate':
      startProgressTask('index', 'Indexing 1,204 documents', noop);
      break;
    case 'failed': {
      const h = startProgressTask('backup', 'Backing up workspace', noop);
      h.fail('Storage almost full — free space, then retry');
      break;
    }
    case 'mixed': {
      const h = startProgressTask('export', 'Exporting documents', noop);
      h.update(82, 128);
      break;
    }
    case 'setup':
      runSetupInBackground(async (report) => {
        report('Contact types', 3, 9);
        await new Promise((resolve) => setTimeout(resolve, 120_000));
      });
      break;
    case 'dictation':
    case 'dictation-low':
    case 'refining':
      publishDictation({
        source: 'vox',
        phase: scenario === 'refining' ? 'transcribing' : 'recording',
        label: 'Vox dictation',
        elapsedMs: 18_000,
        energy: scenario === 'dictation-low' ? 6 : 62,
        stop: scenario === 'refining' ? null : noop,
        queuedReason: null,
      });
      break;
    default:
      break;
  }
}

document.documentElement.classList.toggle('dark', theme === 'dark');
const skinClass = skin === 'none' ? '' : `app-skin-${skin}`;

const Harness: React.FC = () => {
  const [toasts, setToasts] = React.useState<Toast[]>(() => initialToasts());
  const removeToast = React.useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const value = React.useMemo(() => ({ toasts, removeToast }), [toasts, removeToast]) as unknown as React.ContextType<typeof UIContext>;

  React.useEffect(() => {
    seedStores();
  }, []);

  return (
    <>
      <div className={`canvas ${theme}`}>workspace canvas — Activity Island harness ({scenario})</div>
      <div className={`app-root ${skinClass}`}>
        <UIContext.Provider value={value}>
          <ToastContainer />
          <SetupProgressIndicator />
        </UIContext.Provider>
      </div>
    </>
  );
};

createRoot(document.getElementById('root')!).render(<Harness />);
