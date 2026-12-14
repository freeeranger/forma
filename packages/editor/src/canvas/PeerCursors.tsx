/** Other people's pointers on this page, with their names. */
import { useEditor } from "../state/store";
import { useDrawnZoom } from "./motion";

export function PeerCursors() {
  const peers = useEditor((s) => s.peers);
  const page = useEditor((s) => s.page);
  const zoom = useDrawnZoom(); // screen size for the drawn zoom: no re-render per camera move (motion.ts)
  const me = useEditor((s) => s.me?.user.id);
  return (
    <>
      {/* Your own other tabs aren't shown. */}
      {peers
        .filter((p) => p.cursor && p.page === page && p.id !== me)
        .map((p) => (
          <div
            key={p.client}
            className="peer-cursor pointer-events-none absolute z-6 origin-top-left"
            style={{ left: p.cursor!.x, top: p.cursor!.y, transform: `scale(${1 / zoom})`, ["--peer" as string]: p.color }}
            aria-hidden
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path d="M2 2l5.5 14 2.2-5.8L15.5 8z" fill="var(--peer)" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
            </svg>
            <span className="peer-name absolute top-4 left-3.5 rounded-sm bg-(--peer) px-1.5 py-0.75 text-2xs leading-none font-semibold whitespace-nowrap text-white">
              {p.name}
            </span>
          </div>
        ))}
    </>
  );
}
