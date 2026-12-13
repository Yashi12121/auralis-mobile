import { useEffect, useState } from "react";
import { Refresh2Line } from "@mingcute/react";
import { useAuthStore } from "@/features/auth";
import {
  getSyncServerUrl,
  setSyncServerUrl,
  syncAccountNow,
} from "@/shared/api/auralisAccountStore";
import { hasGoogleCloudSync } from "@/shared/api/googleDriveSync";
import { SettingSection } from "../controls";

export function AccountSyncSection() {
  const user = useAuthStore((s) => s.user);
  const [url, setUrl] = useState(() => getSyncServerUrl());
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const googleConnected = hasGoogleCloudSync(user?.email);

  useEffect(() => {
    const fn = (
      window as {
        linerElectron?: {
          getSyncHostInfo?: () => Promise<{ port: number; urls: string[] }>;
        };
      }
    ).linerElectron?.getSyncHostInfo;
    if (!fn) return;
    void fn()
      .then((info) => {
        if (info?.urls) setLanUrls(info.urls);
      })
      .catch(() => {});
  }, []);

  const handleSync = async () => {
    setSyncServerUrl(url);
    setBusy(true);
    setStatus(null);
    const res = await syncAccountNow();
    setBusy(false);
    if (res.ok) {
      setStatus(`Synced via ${res.via || "Cloud"}`);
    } else {
      setStatus(res.error || "Sync failed");
    }
  };

  return (
    <SettingSection label="Google Cloud Sync (PC ↔ Mobile)">
      <div className="flex flex-col gap-[12px] px-[16px] py-[14px]">
        <div className="flex flex-wrap max-md:flex-col max-md:items-stretch items-center justify-between gap-[10px]">
          <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <div className="flex items-center gap-[8px]">
              <span
                className={`size-[8px] shrink-0 rounded-full ${
                  googleConnected ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              <span className="text-body font-[600] text-text-primary truncate">
                {googleConnected
                  ? "Google Account Sync Active"
                  : "Sign in with Google to Sync"}
              </span>
            </div>
            <span className="text-body text-text-tertiary leading-[1.45]">
              {googleConnected
                ? `Auto-syncing Liked Songs, Playlists & History via ${user?.email || "Google Drive AppData"} across PC & Mobile.`
                : "Sign out and sign in with Google once to automatically sync Liked Songs, Playlists & History across PC and Mobile."}
            </span>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSync()}
            className="inline-flex h-[36px] shrink-0 cursor-pointer items-center gap-[6px] rounded-[10px] justify-center bg-btn-primary-bg px-[14px] text-[13px] font-[600] text-btn-primary-text transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <Refresh2Line size={15} className={busy ? "animate-spin" : ""} />
            <span>{busy ? "Syncing..." : "Sync Now"}</span>
          </button>
        </div>

        {status && (
          <span className="text-[12px] font-[500] text-text-secondary">
            {status}
          </span>
        )}

        <details className="pt-[2px]">
          <summary className="cursor-pointer text-[12px] text-text-tertiary select-none">
            Optional: Local LAN / Custom Sync Server URL
          </summary>
          <div className="mt-[8px] flex flex-col gap-[8px]">
            {lanUrls.length > 0 && (
              <div className="flex flex-wrap items-center gap-[6px]">
                {lanUrls.map((lan) => (
                  <button
                    key={lan}
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(lan).catch(() => {});
                      setStatus(`Copied ${lan}`);
                    }}
                    className="cursor-pointer rounded-[8px] border border-black/[0.08] bg-black/[0.04] px-[10px] py-[5px] font-mono text-[12px] text-text-primary hover:bg-black/[0.08] dark:border-white/[0.1] dark:bg-white/[0.06]"
                  >
                    {lan} (Copy)
                  </button>
                ))}
              </div>
            )}
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://192.168.1.x:48124"
              className="w-full rounded-[10px] border border-black/[0.1] bg-black/[0.04] px-[12px] py-[8px] text-[13px] text-text-primary outline-none focus:border-[var(--accent)] dark:border-white/[0.12] dark:bg-white/[0.06]"
            />
          </div>
        </details>
      </div>
    </SettingSection>
  );
}
