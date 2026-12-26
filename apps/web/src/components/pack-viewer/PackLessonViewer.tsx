import "@avana/pack-renderer/styles.css";
import { LessonRenderer } from "@avana/pack-renderer";
import type { PackLessonSession } from "../../lib/protected-pack/packViewerController.js";

interface PackLessonViewerProps {
  title: string;
  sessions: PackLessonSession[];
  completedSessionIds?: string[];
  initialSessionIndex?: number;
  onToggleSessionComplete?: (sessionId: string) => void;
  onSessionIndexChange?: (index: number) => void;
}

/**
 * Offline Protected Pack Lesson Viewer delegating to the shared @avana/pack-renderer LessonRenderer.
 * Preserves full Pack v1 compatibility with sanitized pre-rendered HTML and zero API dependency.
 */
export function PackLessonViewer(props: PackLessonViewerProps) {
  return <LessonRenderer {...props} />;
}
