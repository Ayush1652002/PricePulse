import { useEffect, useRef, useState } from "react";

type UserProfile = {
  id: string;
  email: string;
  displayName?: string | null;
  avatarUrl?: string | null;
};

export default function FeedHeader({
  profile,
  notificationLoading,
  onLogoClick,
  onToggleNotifications,
  onEnableAlerts,
  onLogout,
}: {
  profile: UserProfile | null;
  notificationLoading: boolean;
  onLogoClick: () => void;
  onToggleNotifications: () => void;
  onEnableAlerts: () => void;
  onLogout: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeMenu = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", closeMenu);
    return () => document.removeEventListener("mousedown", closeMenu);
  }, []);

  const initials = (profile?.displayName || profile?.email || "U")
    .split(" ")
    .map((value) => value[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <header className="border-b border-slate-800 px-6 md:px-8 py-4 flex justify-between items-center sticky top-0 z-20 bg-slate-950/95 backdrop-blur">
      <button onClick={onLogoClick} className="text-2xl font-bold text-violet-500">
        PricePulse
      </button>

      <div className="flex items-center gap-3">
        <button
          onClick={onToggleNotifications}
          className="hidden sm:block bg-violet-600 hover:bg-violet-500 px-4 py-2 rounded-lg text-sm font-medium"
        >
          🔔 Notifications
        </button>

        <button
          onClick={onEnableAlerts}
          disabled={notificationLoading}
          className="hidden sm:block bg-slate-800 hover:bg-slate-700 disabled:opacity-60 px-4 py-2 rounded-lg text-sm font-medium"
        >
          {notificationLoading ? "Checking..." : "Enable alerts"}
        </button>

        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((open) => !open)}
            className="flex items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-slate-900 transition"
          >
            {profile?.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt="Profile"
                className="w-9 h-9 rounded-full object-cover border border-slate-700"
              />
            ) : (
              <span className="w-9 h-9 rounded-full bg-violet-600 grid place-items-center text-sm font-bold">
                {initials}
              </span>
            )}

            <span className="hidden md:block text-left max-w-36">
              <span className="block text-sm font-semibold truncate">
                {profile?.displayName || "Account"}
              </span>
              <span className="block text-xs text-slate-500 truncate">
                {profile?.email}
              </span>
            </span>

            <span className="text-slate-500">⌄</span>
          </button>

          {menuOpen && (
            <div className="absolute right-0 mt-2 w-72 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl p-3">
              <div className="flex items-center gap-3 p-3 border-b border-slate-800">
                {profile?.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt="Profile"
                    className="w-11 h-11 rounded-full object-cover"
                  />
                ) : (
                  <span className="w-11 h-11 rounded-full bg-violet-600 grid place-items-center font-bold">
                    {initials}
                  </span>
                )}

                <div className="min-w-0">
                  <p className="font-semibold truncate">
                    {profile?.displayName || "PricePulse User"}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {profile?.email}
                  </p>
                </div>
              </div>

              <button
                onClick={onEnableAlerts}
                disabled={notificationLoading}
                className="sm:hidden w-full text-left px-3 py-2.5 mt-2 rounded-lg hover:bg-slate-800 text-sm"
              >
                🔔 {notificationLoading ? "Checking..." : "Enable notifications"}
              </button>

              <button
                onClick={onLogout}
                className="w-full text-left px-3 py-2.5 mt-1 rounded-lg hover:bg-slate-800 text-red-400 text-sm"
              >
                Log out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}