export default function NotificationsPanel({
  open,
  notifications,
}: {
  open: boolean;
  notifications: any[];
}) {
  if (!open) return null;

  return (
    <div className="max-w-6xl mx-auto px-6 pt-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
        <h3 className="text-lg font-semibold mb-4">Notifications</h3>

        {notifications.length === 0 ? (
          <p className="text-slate-500 text-sm">No notifications yet.</p>
        ) : (
          <div className="space-y-3">
            {notifications.map((notification) => (
              <div
                key={notification.id}
                className="border border-slate-800 rounded-xl p-4"
              >
                <p className="font-medium">
                  Price Alert:{" "}
                  {notification.alert?.trackedProduct?.product?.title || "Product"}
                </p>
                <p className="text-sm text-slate-400 mt-1">
                  Your target price was reached.
                </p>
                <div className="flex justify-between mt-2">
                  <span className="text-xs text-slate-500">
                    {new Date(notification.createdAt).toLocaleString()}
                  </span>
                  <span className="text-xs text-emerald-400">
                    {notification.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
