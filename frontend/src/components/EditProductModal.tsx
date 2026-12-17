type Tracking = any;

export default function EditProductModal({
  product,
  title,
  target,
  status,
  price,
  onTitleChange,
  onTargetChange,
  onStatusChange,
  onPriceChange,
  onClose,
  onSave,
  saving,
}: {
  product: Tracking | null;
  title: string;
  target: string;
  status: "ACTIVE" | "PAUSED" | "STOPPED";
  price: string;
  onTitleChange: (value: string) => void;
  onTargetChange: (value: string) => void;
  onStatusChange: (value: "ACTIVE" | "PAUSED" | "STOPPED") => void;
  onPriceChange: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
  saving: boolean;
}) {
  if (!product) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 px-4 grid place-items-center">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h3 className="text-xl font-semibold">Edit product</h3>
            <p className="text-sm text-slate-500 mt-1">
              Update tracking details.
            </p>
          </div>

          <button
            onClick={onClose}
            className="text-slate-500 hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="text-sm text-slate-400">Product name</label>
            <input
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-3"
            />
          </div>

          <div>
            <label className="text-sm text-slate-400">Target price</label>
            <input
              type="number"
              min="0.01"
              value={target}
              onChange={(e) => onTargetChange(e.target.value)}
              className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-3"
            />
          </div>

          <div>
            <label className="text-sm text-slate-400">
              Current price (manual override)
            </label>
            <input
              type="number"
              min="0.01"
              value={price}
              onChange={(e) => onPriceChange(e.target.value)}
              placeholder="Override the scraped price if it's wrong"
              className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-3"
            />
            <p className="text-xs text-slate-500 mt-1">
              Use this if automatic price checks fetch the wrong price.
              Leave unchanged to keep the current value.
            </p>
          </div>

          <div>
            <label className="text-sm text-slate-400">Tracking status</label>
            <select
              value={status}
              onChange={(e) =>
                onStatusChange(
                  e.target.value as "ACTIVE" | "PAUSED" | "STOPPED"
                )
              }
              className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-3"
            >
              <option value="ACTIVE">Active</option>
              <option value="PAUSED">Paused</option>
              <option value="STOPPED">Stopped</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-3 mt-6">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-700"
          >
            Cancel
          </button>
          <button
            onClick={onSave}
            disabled={!title.trim() || Number(target) <= 0 || saving}
            className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50"
          >
            Save changes
          </button>
        </div>
      </div>
    </div>
  );
}