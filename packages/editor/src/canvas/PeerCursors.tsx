/** Other people's pointers on this page, with their names. */
import { useEditor } from "../state";

export function PeerCursors() {
  const peers = useEditor((s) => s.peers);
  const page = useEditor((s) => s.page);
  const zoom = useEditor((s) => s.camera.zoom);
  const me = useEditor((s) => s.me?.user.id);
  return (
    <>
      {/* Your own other tabs aren't shown. */}
      {peers.filter((p) => p.cursor && p.page === page && p.id !== me).map((p) => (
        <div
          key={p.client}
          className="peer-cursor"
          style={{ left: p.cursor!.x, top: p.cursor!.y, transform: `scale(${1 / zoom})`, ["--peer" as string]: p.color }}
          aria-hidden
        >
          <svg width="18" height="18" viewBox="0 0 18 18"><path d="M2 2l5.5 14 2.2-5.8L15.5 8z" fill="var(--peer)" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" /></svg>
          <span className="peer-name">{p.name}</span>
        </div>
      ))}
    </>
  );
}
