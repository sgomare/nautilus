'use client';

import { useEffect, useId, useRef, useState } from 'react';

// ==============================================================================
// MermaidBlock - renders Mermaid flowchart source as an inline SVG diagram.
//
// Mermaid is pulled in with a dynamic import() inside useEffect, so it is never
// evaluated during server rendering or the static-export prerender (it needs a
// DOM and pulls in a large dependency graph). If parsing or rendering fails the
// diagram source is shown verbatim instead of an error.
// ==============================================================================

type RenderState = 'rendering' | 'rendered' | 'failed';

export function MermaidBlock({ source }: { source: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const reactId = useId();
  // useId returns something like ":r1:" - strip the punctuation so the value is
  // safe to use as a DOM/svg id.
  const diagramId = `nautilus-mermaid-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const [state, setState] = useState<RenderState>('rendering');

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    setState('rendering');

    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        // 'strict' sanitizes diagram labels, so markup from untrusted input cannot execute.
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral' });
        const { svg } = await mermaid.render(diagramId, source);
        if (cancelled) return;
        container.innerHTML = svg;
        setState('rendered');
      } catch {
        if (cancelled) return;
        // A failed render can leave mermaid's scratch node in <body>; drop it so
        // it cannot collide with a later render.
        dropScratchNodes(diagramId, container);
        setState('failed');
      }
    })();

    return () => {
      cancelled = true;
      container.innerHTML = '';
    };
  }, [diagramId, source]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      {/* Always mounted so a re-render after a failure still has a target. */}
      <div ref={containerRef} className="overflow-x-auto [&>svg]:mx-auto" />

      {state === 'rendering' && <p className="mt-2 text-xs text-slate-500">Rendering diagram…</p>}

      {state === 'failed' && (
        <div className="mt-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Diagram source</p>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
            <code>{source}</code>
          </pre>
        </div>
      )}
    </div>
  );
}

/** Best-effort removal of mermaid's temporary render nodes (never ours). */
function dropScratchNodes(diagramId: string, container: HTMLElement) {
  try {
    const nodes = document.querySelectorAll(`[id^="${diagramId}"], [id^="d${diagramId}"]`);
    nodes.forEach((node) => {
      if (!container.contains(node)) node.remove();
    });
  } catch {
    // Cosmetic cleanup only - never let it break the fallback path.
  }
}