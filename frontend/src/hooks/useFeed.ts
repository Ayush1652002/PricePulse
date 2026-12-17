import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  checkProductPrice,
  deleteProduct,
  getNotifications,
  getPriceHistory,
  getProfile,
  getProducts,
  logout,
  resetAlert,
  updateProduct,
  updateProductPrice,
} from "../services/api";
import {
  enablePushAlertsWithDiagnostics,
  showNativeNotification,
} from "../utils/pushDiagnostics";

export type UserProfile = {
  id: string;
  email: string;
  displayName?: string | null;
  avatarUrl?: string | null;
};

export type Tracking = any;

export function useFeed() {
  const navigate = useNavigate();

  const [products, setProducts] = useState<Tracking[]>([]);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const [notificationLoading, setNotificationLoading] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const [actionId, setActionId] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, any[]>>({});
  const [historyOpen, setHistoryOpen] = useState<Record<string, boolean>>({});
  const historyOpenRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    historyOpenRef.current = historyOpen;
  }, [historyOpen]);

  const [editProduct, setEditProduct] = useState<Tracking | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editTarget, setEditTarget] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editStatus, setEditStatus] =
    useState<"ACTIVE" | "PAUSED" | "STOPPED">("ACTIVE");

  const loadProducts = async () => {
    try {
      const data = await getProducts();
      setProducts(data.products);

      for (const p of data.products) {
        if (historyOpenRef.current[p.product.id]) {
          try {
            const histData = await getPriceHistory(p.product.id);
            setHistory((current) => ({ ...current, [p.product.id]: histData.history }));
          } catch {}
        }
      }
    } catch {}
  };

  useEffect(() => {
    Promise.all([getProducts(), getProfile()])
      .then(([productData, profileData]) => {
        setProducts(productData.products);
        setProfile(profileData.user);
      })
      .catch((error) => {
        console.error(error);
        navigate("/");
      })
      .finally(() => setLoading(false));

    const interval = setInterval(() => void loadProducts(), 10000);
    const onFocus = () => void loadProducts();
    window.addEventListener("focus", onFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [navigate]);

  const handleLogout = async () => {
    try {
      await logout();
    } finally {
      navigate("/");
    }
  };

  const handleNotifications = async () => {
    setNotificationLoading(true);
    try {
      await enablePushAlertsWithDiagnostics();
    } finally {
      setNotificationLoading(false);
    }
  };

  const handleNotificationList = async () => {
    try {
      const data = await getNotifications();
      setNotifications(data.notifications);
      setNotificationsOpen((open) => !open);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to load notifications.");
    }
  };

  const openEdit = (tracking: Tracking) => {
    setEditProduct(tracking);
    setEditTitle(tracking.product.title);
    setEditTarget(String(tracking.targetPrice));
    setEditPrice(String(tracking.product.listings[0]?.currentPrice ?? ""));
    setEditStatus(tracking.status);
  };

  const saveEdit = async () => {
    if (!editProduct) return;
    setActionId(editProduct.id);

    try {
      await updateProduct(editProduct.product.id, {
        title: editTitle.trim(),
        targetPrice: Number(editTarget),
        status: editStatus,
      });

      const listing = editProduct.product.listings[0];
      const newPrice = Number(editPrice);
      if (listing && newPrice > 0 && newPrice !== Number(listing.currentPrice)) {
        await updateProductPrice(editProduct.product.id, newPrice, listing.currency);
      }

      await loadProducts();
      setEditProduct(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to update product.");
    } finally {
      setActionId(null);
    }
  };

  const handleStatusChange = async (
    tracking: Tracking,
    status: "ACTIVE" | "STOPPED",
    confirmMsg?: string
  ) => {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setActionId(tracking.id);
    try {
      await updateProduct(tracking.product.id, { status });
      await loadProducts();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to update tracking.");
    } finally {
      setActionId(null);
    }
  };

  const handleDelete = async (tracking: Tracking) => {
    if (!window.confirm(`Delete "${tracking.product.title}" permanently? This cannot be undone.`)) {
      return;
    }
    setActionId(tracking.id);
    try {
      await deleteProduct(tracking.product.id);
      await loadProducts();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to delete product.");
    } finally {
      setActionId(null);
    }
  };

  const handleHistory = async (id: string) => {
    const open = !historyOpen[id];
    setHistoryOpen((current) => ({ ...current, [id]: open }));
    if (!open) return;

    try {
      const data = await getPriceHistory(id);
      setHistory((current) => ({ ...current, [id]: data.history }));
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to load price history.");
      setHistoryOpen((current) => ({ ...current, [id]: false }));
    }
  };

  const handleCheck = async (tracking: Tracking) => {
    setActionId(tracking.id);
    try {
      await checkProductPrice(tracking.product.id);
      await loadProducts();

      const productData = await getProducts();
      setProducts(productData.products);

      const updated = productData.products.find((p: Tracking) => p.id === tracking.id);
      if (updated?.alert?.isBelowTarget) {
        showNativeNotification(
          `🎉 Price Alert: ${updated.product.title}`,
          `Price dropped to ₹${updated.product.listings[0]?.currentPrice}! Your target: ₹${updated.targetPrice}`
        );
      }

      if (historyOpen[tracking.product.id]) {
        const data = await getPriceHistory(tracking.product.id);
        setHistory((current) => ({ ...current, [tracking.product.id]: data.history }));
      }
      alert("Price check completed.");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Price check failed.");
    } finally {
      setActionId(null);
    }
  };

  const handleResetAlert = async (tracking: Tracking) => {
    setActionId(tracking.id);
    try {
      await resetAlert(tracking.product.id);
      await loadProducts();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to reset alert.");
    } finally {
      setActionId(null);
    }
  };

  return {
    navigate,
    products,
    profile,
    loading,
    notificationLoading,
    notifications,
    notificationsOpen,
    actionId,
    history,
    historyOpen,
    editProduct,
    setEditProduct,
    editTitle,
    setEditTitle,
    editTarget,
    setEditTarget,
    editPrice,
    setEditPrice,
    editStatus,
    setEditStatus,
    handleLogout,
    handleNotifications,
    handleNotificationList,
    openEdit,
    saveEdit,
    handleStatusChange,
    handleDelete,
    handleHistory,
    handleCheck,
    handleResetAlert,
  };
}