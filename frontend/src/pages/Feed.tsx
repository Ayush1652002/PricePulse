import FeedHeader from "../components/FeedHeader";
import ProductCard from "../components/ProductCard";
import NotificationsPanel from "../components/NotificationsPanel";
import EditProductModal from "../components/EditProductModal";
import { useFeed } from "../hooks/useFeed";

export default function Feed() {
  const feed = useFeed();

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <FeedHeader
        profile={feed.profile}
        notificationLoading={feed.notificationLoading}
        onLogoClick={() => feed.navigate("/feed")}
        onToggleNotifications={feed.handleNotificationList}
        onEnableAlerts={feed.handleNotifications}
        onLogout={feed.handleLogout}
      />

      <NotificationsPanel
        open={feed.notificationsOpen}
        notifications={feed.notifications}
      />

      <main className="max-w-6xl mx-auto px-6 py-10">
        <div className="flex justify-between items-start gap-6 mb-8">
          <div>
            <p className="text-violet-400 text-sm font-semibold mb-2">
              PRICE TRACKER
            </p>
            <h2 className="text-3xl font-bold">Your Products</h2>
            <p className="text-slate-400 mt-2">
              Track prices and get alerted when your target price is reached.
            </p>
          </div>

          <button
            onClick={() => feed.navigate("/add-product")}
            className="shrink-0 bg-violet-600 hover:bg-violet-500 px-4 py-2 rounded-lg font-medium"
          >
            + Add Product
          </button>
        </div>

        {feed.loading ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-slate-400">
            Loading your products...
          </div>
        ) : feed.products.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center">
            <div className="text-4xl mb-4">🛒</div>
            <h3 className="text-xl font-semibold">Nothing tracked yet</h3>
            <p className="text-slate-400 mt-2 mb-6">
              Add a product link and PricePulse will track its price for you.
            </p>
            <button
              onClick={() => feed.navigate("/add-product")}
              className="bg-violet-600 hover:bg-violet-500 px-5 py-2.5 rounded-lg font-medium"
            >
              Track your first product
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {feed.products.map((tracking) => (
              <ProductCard
                key={tracking.id}
                tracking={tracking}
                busy={feed.actionId === tracking.id}
                history={feed.history[tracking.product.id]}
                historyOpen={Boolean(feed.historyOpen[tracking.product.id])}
                onEdit={() => feed.openEdit(tracking)}
                onStop={() =>
                  feed.handleStatusChange(
                    tracking,
                    "STOPPED",
                    `Stop tracking "${tracking.product.title}"?`
                  )
                }
                onResume={() => feed.handleStatusChange(tracking, "ACTIVE")}
                onDelete={() => feed.handleDelete(tracking)}
                onCheck={() => feed.handleCheck(tracking)}
                onHistory={() => feed.handleHistory(tracking.product.id)}
                onResetAlert={() => feed.handleResetAlert(tracking)}
              />
            ))}
          </div>
        )}
      </main>

      <EditProductModal
        product={feed.editProduct}
        title={feed.editTitle}
        target={feed.editTarget}
        status={feed.editStatus}
        price={feed.editPrice}
        onTitleChange={feed.setEditTitle}
        onTargetChange={feed.setEditTarget}
        onStatusChange={feed.setEditStatus}
        onPriceChange={feed.setEditPrice}
        onClose={() => feed.setEditProduct(null)}
        onSave={feed.saveEdit}
        saving={feed.actionId === feed.editProduct?.id}
      />
    </div>
  );
}