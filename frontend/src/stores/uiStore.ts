import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { DocumentTarget } from '@/tutorials/documentationRegistry';
import { captureFeedbackContext, type FeedbackContext } from '@/features/feedback/feedbackContext';

interface UIStore {
  feedback: FeedbackContext | null;
  documentTarget: DocumentTarget | null;
  documentOpener: HTMLElement | null;
  openFeedback: (feature: string) => void;
  closeFeedback: () => void;
  openDocument: (target: DocumentTarget, opener?: HTMLElement) => void;
  closeDocument: () => void;
}

/** Window-local overlay intent; no persisted active-feature or navigation state. */
export const useUIStore = create<UIStore>()(
  devtools(
    (set) => ({
      feedback: null,
      documentTarget: null,
      documentOpener: null,
      openFeedback: (feature) => {
        set({ feedback: captureFeedbackContext(feature) });
      },
      closeFeedback: () => {
        set({ feedback: null });
      },
      openDocument: (documentTarget, documentOpener) => {
        set({ documentTarget, documentOpener: documentOpener ?? null });
      },
      closeDocument: () => {
        set({ documentTarget: null });
      },
    }),
    { name: 'ui-store' },
  ),
);
