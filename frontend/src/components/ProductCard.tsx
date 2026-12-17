type Tracking = any;

export default function ProductCard({
  tracking,
  busy,
  history,
  historyOpen,
  onEdit,
  onStop,
  onResume,
  onDelete,
  onCheck,
  onHistory,
  onResetAlert,
}: {
  tracking: Tracking;
  busy: boolean;
  history?: any[];
  historyOpen: boolean;
  onEdit: () => void;
  onStop: () => void;
  onResume: () => void;
  onDelete: () => void;
  onCheck: () => void;
  onHistory: () => void;
  onResetAlert: () => void;
}) {
  const product = tracking.product;
  const below = tracking.alert?.isBelowTarget;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
      <div className="flex justify-between items-start mb-5 gap-4">
        <div className="min-w-0">
          <h3 className="text-2xl font-semibold truncate">{product.title}</h3>
          <p className="text-slate-400 mt-2">
            Target price:{" "}
            <span className="text-violet-400 font-semibold">
              ₹{tracking.targetPrice}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={
              below
                ? "bg-emerald-500/10 text-emerald-400 px-3 py-1 rounded-full text-sm font-semibold border border-emerald-500/30"
                : "bg-green-500/10 text-green-400 px-3 py-1 rounded-full text-sm"
            }
          >
            {below ? "🎉 TARGET REACHED" : tracking.status}
          </span>

          <button
            onClick={onEdit}
            className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-violet-500 text-sm"
          >
            Edit
          </button>

          {tracking.status === "STOPPED" ? (
            <button
              onClick={onResume}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg border border-emerald-900/70 hover:border-emerald-500 text-emerald-400 text-sm disabled:opacity-50"
            >
              {busy ? "..." : "Resume"}
            </button>
          ) : (
            <button
              onClick={onStop}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg border border-amber-900/70 hover:border-amber-500 text-amber-400 text-sm disabled:opacity-50"
            >
              {busy ? "..." : "Stop"}
            </button>
          )}

          <button
            onClick={onDelete}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg border border-red-900/70 hover:border-red-500 text-red-400 text-sm disabled:opacity-50"
          >
            {busy ? "..." : "Delete"}
          </button>
        </div>
      </div>

      {below && (
        <div className="mb-5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold text-emerald-300">
              Price is at or below your target 🎉
            </p>
            <p className="text-sm text-slate-400 mt-1">
              You can reset this alert after reviewing the deal.
            </p>
          </div>

          <button
            onClick={onResetAlert}
            disabled={busy}
            className="text-sm border border-slate-700 rounded-lg px-3 py-2 hover:border-violet-500 disabled:opacity-50"
          >
            Reset alert
          </button>
        </div>
      )}

      <div className="grid md:grid-cols-4 gap-4">
        {product.listings.map((listing: any) => (
          <a
            key={listing.id}
            href={listing.url}
            target="_blank"
            rel="noreferrer"
            className="bg-slate-950 border border-slate-800 rounded-xl p-5 hover:border-violet-500 transition"
          >
            <p className="text-violet-400 font-semibold">
              {listing.marketplace.name}
            </p>
            <p className="text-2xl font-bold mt-3">
              {listing.currency} {listing.currentPrice}
            </p>

            {listing.previousPrice !== null && (
              <p className="text-xs text-slate-500 mt-1">
                Previous: {listing.currency} {listing.previousPrice}
              </p>
            )}

            <p className="text-slate-500 text-sm mt-2">View product →</p>
          </a>
        ))}
      </div>

      <div className="flex flex-wrap gap-3 mt-5 pt-5 border-t border-slate-800">
        <button
          onClick={onCheck}
          disabled={busy}
          className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm disabled:opacity-50"
        >
          {busy ? "Checking..." : "Check price now"}
        </button>

        <button
          onClick={onHistory}
          className="px-4 py-2 rounded-lg border border-slate-700 hover:border-violet-500 text-sm"
        >
          {historyOpen ? "Hide price history" : "View price history"}
        </button>
      </div>

      {historyOpen && (
        <div className="mt-4 rounded-xl bg-slate-950 border border-slate-800 p-4">
          {history?.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-slate-500 border-b border-slate-800">
                  <tr>
                    <th className="text-left py-2">Marketplace</th>
                    <th className="text-left py-2">Price</th>
                    <th className="text-left py-2">Checked</th>
                  </tr>
                </thead>
                <tbody>
                  {[...history]
                    .reverse()
                    .slice(0, 10)
                    .map((item: any) => (
                      <tr
                        key={item.id}
                        className="border-b border-slate-900 last:border-0"
                      >
                        <td className="py-2.5">
                          {item.listing?.marketplace?.name || "Marketplace"}
                        </td>
                        <td className="py-2.5 font-semibold">
                          {item.currency} {item.price}
                        </td>
                        <td className="py-2.5 text-slate-500">
                          {new Date(item.checkedAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              No price history recorded yet.
            </p>
          )}
        </div>
      )}
    </div>
  );
}



