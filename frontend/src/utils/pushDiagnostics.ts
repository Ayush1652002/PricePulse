import { subscribeToNotifications } from "../services/api";
import { registerPushNotifications } from "../services/push.service";

export function showNativeNotification(title: string, body: string) {
  if (!("Notification" in window)) return;
  if (Notification.permission === "granted") {
    new Notification(title, { body, icon: "/favicon.ico" });
  } else if (Notification.permission !== "denied") {
    Notification.requestPermission().then((permission) => {
      if (permission === "granted") {
        new Notification(title, { body, icon: "/favicon.ico" });
      }
    });
  }
}

export async function enablePushAlertsWithDiagnostics() {
  const isSecure = window.isSecureContext;
  const hasSW = "serviceWorker" in navigator;
  const hasPush = "PushManager" in window;
  const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;

  console.log("[Diagnostic Info]:", {
    isSecure,
    hasSW,
    hasPush,
    currentPermission: "Notification" in window ? Notification.permission : "Not Supported",
    vapidKeyLength: vapidKey ? vapidKey.length : 0,
  });

  try {
    if (!isSecure) {
      throw new Error("Site is not in a Secure Context (HTTPS or localhost required for Push).");
    }
    if (!hasSW) {
      throw new Error("Service Workers are not supported in this browser mode.");
    }
    if (!hasPush) {
      throw new Error("PushManager is not supported in this browser.");
    }
    if (!vapidKey) {
      throw new Error("VITE_VAPID_PUBLIC_KEY is missing from frontend environment.");
    }

    const requestedPermission = await Notification.requestPermission();
    if (requestedPermission !== "granted") {
      throw new Error(`Notification permission was ${requestedPermission} by browser.`);
    }

    const subscription = await registerPushNotifications();
    await subscribeToNotifications(subscription);
    alert("✅ Notifications enabled successfully! 🔔");
  } catch (error: any) {
    console.error("[Diagnostic Error]:", error);
    alert(
      `🔍 Push Diagnostic Report:\n\n` +
        `• Permission: ${"Notification" in window ? Notification.permission : "N/A"}\n` +
        `• Secure Context (HTTPS): ${isSecure ? "YES" : "NO"}\n` +
        `• Service Worker: ${hasSW ? "YES" : "NO"}\n` +
        `• PushManager: ${hasPush ? "YES" : "NO"}\n` +
        `• VAPID Key: ${vapidKey ? `Present (${vapidKey.length} chars)` : "MISSING ❌"}\n\n` +
        `❌ Exact Error: ${error?.message || error}`
    );
  }
}