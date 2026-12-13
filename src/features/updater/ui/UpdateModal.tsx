import Dialog from "@/shared/ui/Dialog";
import { DialogActions, DialogButton, DialogHeader } from "@/shared/ui";
import { LinkLine } from "@mingcute/react";
import { useTranslation } from "@/languages";
import { getPendingUpdateUrl } from "@/mobile/githubUpdater";
import { useUpdaterStore } from "../store/updaterStore";

export default function UpdateModal() {
  const { t } = useTranslation();
  const isDialogOpen = useUpdaterStore((state) => state.isDialogOpen);
  const updateInfo = useUpdaterStore((state) => state.updateInfo);
  const skipUpdate = useUpdaterStore((state) => state.skipUpdate);
  const startDownload = useUpdaterStore((state) => state.startDownload);

  if (!updateInfo) return null;

  const changelogUrl = getPendingUpdateUrl();

  return (
    <Dialog
      open={isDialogOpen}
      onOpenChange={(open) => {
        if (!open) skipUpdate();
      }}
      maxWidth={360}
    >
      <div className="flex flex-col gap-[16px] px-[20px] pb-[20px]">
        <DialogHeader
          title={t("updater.modal_title") || "New Update Available"}
          description={
            <>
              {t("updater.modal_desc", { version: updateInfo.version }) ||
                `A new version of Auralis (v${updateInfo.version}) is ready.`}
              {changelogUrl ? (
                <>
                  {" "}
                  <a
                    href={changelogUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      window.open(
                        changelogUrl,
                        "_blank",
                        "noopener,noreferrer",
                      );
                    }}
                    className="inline-flex items-center gap-[3px] text-[#2383e2] hover:bg-[#2383e2]/10 dark:hover:bg-[#2383e2]/15 px-[5px] py-[1px] -mx-[3px] rounded-control font-[500] cursor-pointer align-baseline select-none transition-colors"
                  >
                    <span>{t("updater.view_changelog") || "Changelog"}</span>
                    <LinkLine size={12} className="inline shrink-0 opacity-80" />
                  </a>
                </>
              ) : null}
            </>
          }
        />

        <DialogActions>
          <DialogButton onClick={skipUpdate}>
            {t("updater.skip_button") || "Skip"}
          </DialogButton>
          <DialogButton variant="primary" onClick={() => void startDownload()}>
            {t("updater.update_button") || "Update"}
          </DialogButton>
        </DialogActions>
      </div>
    </Dialog>
  );
}
