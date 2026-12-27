/**
 * A panel of the map on its way (27 Dec 2026): its shape in the sheet at once, the map staying where
 * it is, so a tap is answered the moment it lands even while the panel is still being read.
 */
export default function MapPanelLoading() {
  return (
    <div aria-busy="true" className="flex flex-col gap-3 pt-1" data-map-loading>
      <div className="flex items-center gap-2">
        <span className="size-11 shrink-0 animate-pulse rounded-full bg-sand-100" />
        <span className="h-6 w-40 animate-pulse rounded-lg bg-sand-100" />
      </div>
      {[0, 1, 2].map((i) => (
        <span key={i} className="block h-16 animate-pulse rounded-2xl bg-sand-100" />
      ))}
    </div>
  );
}
