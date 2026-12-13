import { useEffect, useState } from "react";
import { Refresh2Line } from "@mingcute/react";
import {
  getSyncServerUrl,
  setSyncServerUrl,
  syncAccountNow,
} from "@/shared/api/auralisAccountStore";
import { SettingSection } from "../controls";

export function AccountSyncSection() {
  const [url, setUrl] = useState(() => getSyncServerUrl());
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  const handleSaveAndSync = async () => {
    setSyncServerUrl(url);
    setBusy(true);
    setStatus(null);
    const res = await syncAccountNow();
    setBusy(false);
    if (res.ok) {
      setStatus("Synced PC & Mobile library");
    } else {
      setStatus(res.error || "Sync failed");
    }
  };

  return (
    <SettingSection label="PC & Mobile Sync">
      <div className="flex flex-col gap-[10px] px-[16px] py-[14px]">
        <div className="flex flex-col gap-[4px]">
          <span className="text-body font-[500] text-text-primary">
            Sync Server URL (Likes, Playlists & History)
          </span>
          <span className="text-meta text-text-tertiary leading-[1.45]">
            {lanUrls.length > 0
              ? `On your phone (same Wi-Fi), enter: ${lanUrls[0]} — or deploy server-rust for 4G/5G sync anywhere.`
              : "Enter your PC LAN URL (shown in PC Settings → Account) or your Auralis Rust Sync Server URL."}
          </span>
        </div>

        {lanUrls.length > 0 && (
          <div className="flex flex-wrap items-center gap-[8px]">
            {lanUrls.map((lan) => (
              <button
                key={lan}
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(lan).catch(() => {});
                  setStatus(`Copied ${lan}`);
                }}
                className="cursor-pointer rounded-[8px] border border-black/[0.08] bg-black/[0.04] px-[10px] py-[5px] font-mono text-[12px] text-text-primary hover:bg-black/[0.08] dark:border-white/[0.1] dark:bg-white/[0.06] dark:hover:bg-white/[0.1]"
              >
                {lan} (Copy)
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-[8px]">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="http://192.168.1.x:48124"
            className="min-w-[200px] flex-1 rounded-[10px] border border-black/[0.1] bg-black/[0.04] px-[12px] py-[8px] text-[13px] text-text-primary outline-none focus:border-[var(--accent)] dark:border-white/[0.12] dark:bg-white/[0.06]"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSaveAndSync()}
            className="inline-flex h-[36px] shrink-0 cursor-pointer items-center gap-[6px] rounded-[10px] bg-[var(--accent)] px-[14px] text-[13px] font-[600] text-white transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <Refresh2Line size={15} className={busy ? "animate-spin" : ""} />
            <span>{busy ? "Syncing..." : "Sync Now"}</span>
          </button>
        </div>

        {status && (
          <span className="text-[12px] text-text-secondary">{status}</span>
        )}
      </div>
    </SettingSection>
  );
}
