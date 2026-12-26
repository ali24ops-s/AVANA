import { hardenMindMapHtml } from "../../lib/protected-pack/packViewerController.js";

interface PackMindMapViewerProps {
  mindMapHtml: string | null;
}

export function PackMindMapViewer({ mindMapHtml }: PackMindMapViewerProps) {
  if (!mindMapHtml) {
    return (
      <div className="max-w-[1320px] mx-auto px-3 sm:px-7 py-6">
        <div className="rounded-2xl border border-[#E2E7EA] bg-white p-6 text-center text-sm text-[#5B6268] shadow-[0_2px_8px_rgba(26,34,38,0.04)]">
          نقشه ذهنی در این بسته موجود نیست.
        </div>
      </div>
    );
  }

  return (
    <iframe
      title="نقشه ذهنی تعاملی AVANA"
      sandbox="allow-scripts"
      srcDoc={hardenMindMapHtml(mindMapHtml)}
      className="w-full h-full border-0 block bg-white"
    />
  );
}
