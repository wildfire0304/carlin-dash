import { create } from "zustand";
import { persist } from "zustand/middleware";

interface GlossaryProgressState {
  masteredIds: string[];
  bookmarkedIds: string[];
  showEnglish: boolean;
  toggleMastered: (id: string) => void;
  markMastered: (id: string, mastered: boolean) => void;
  toggleBookmark: (id: string) => void;
  setShowEnglish: (show: boolean) => void;
  resetProgress: () => void;
}

export const useGlossaryProgressStore = create<GlossaryProgressState>()(
  persist(
    (set) => ({
      masteredIds: [],
      bookmarkedIds: [],
      showEnglish: true,
      toggleMastered: (id) =>
        set((s) => ({
          masteredIds: s.masteredIds.includes(id)
            ? s.masteredIds.filter((x) => x !== id)
            : [...s.masteredIds, id],
        })),
      markMastered: (id, mastered) =>
        set((s) => {
          const exists = s.masteredIds.includes(id);
          if (mastered && !exists) return { masteredIds: [...s.masteredIds, id] };
          if (!mastered && exists) return { masteredIds: s.masteredIds.filter((x) => x !== id) };
          return s;
        }),
      toggleBookmark: (id) =>
        set((s) => ({
          bookmarkedIds: s.bookmarkedIds.includes(id)
            ? s.bookmarkedIds.filter((x) => x !== id)
            : [...s.bookmarkedIds, id],
        })),
      setShowEnglish: (showEnglish) => set({ showEnglish }),
      resetProgress: () => set({ masteredIds: [], bookmarkedIds: [] }),
    }),
    {
      name: "carlin-dash-glossary-progress",
    },
  ),
);
