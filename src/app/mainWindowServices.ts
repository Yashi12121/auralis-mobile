import { initTelemetry } from "@/shared/telemetry";
import {
  forgetStorageAnalytics,
  initBackgroundStorageAnalytics,
} from "@/shared/utils/cacheManager";
import { api, initEdgeKey, registerSignOutTask } from "@/shared/api";
import { initClientVisitorSession } from "@/shared/youtube";
import { initBundleStampLog } from "@/shared/utils/bundleStampLog";
import { initSavedTracks } from "@/features/library/saved";
import { initConnectivity } from "@/features/connectivity";
import { useUpdaterStore } from "@/features/updater";

export function initMainWindowServices() {
  initTelemetry();
  initBackgroundStorageAnalytics();
  initClientVisitorSession();
  initBundleStampLog();
  initConnectivity();
  initSavedTracks();
  initEdgeKey(() => api.fetchEdgeKey());
  registerSignOutTask(forgetStorageAnalytics);
  setTimeout(() => {
    void useUpdaterStore.getState().checkForUpdates();
  }, 4000);
}
