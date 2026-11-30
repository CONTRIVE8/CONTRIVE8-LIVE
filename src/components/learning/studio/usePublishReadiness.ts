import { useContainerItems, useQuestions, type ContentDraft } from "@/hooks/useLearning";
import { isContainerType, isQuizType, publishProblems } from "@/lib/learning";
import { cleanData } from "./studioModel";

export interface Readiness { problems: string[]; checklist: { label: string; ok: boolean }[]; ready: boolean; loading: boolean }

/** What still blocks publishing. The database checks the same rules again, so this is guidance, not the gate. */
export function usePublishReadiness(draft: ContentDraft, contentId: string | undefined): Readiness {
  const questions = useQuestions(isQuizType(draft.type) ? contentId : undefined);
  const items = useContainerItems(isContainerType(draft.type) ? contentId : undefined);
  const loading = (isQuizType(draft.type) && questions.isLoading) || (isContainerType(draft.type) && items.isLoading);
  const input = {
    type: draft.type, title: draft.title, media_path: draft.media_path, body: draft.body, external_url: draft.external_url,
    questionCount: questions.data?.length ?? 0, childCount: items.data?.length ?? 0, data: cleanData(draft.data),
  };
  const problems = publishProblems(input);
  const every = publishProblems({ type: draft.type, title: "", questionCount: 0, childCount: 0 });
  const checklist = every.map((label) => ({ label, ok: !problems.includes(label) }));
  return { problems, checklist, ready: !loading && problems.length === 0, loading };
}
