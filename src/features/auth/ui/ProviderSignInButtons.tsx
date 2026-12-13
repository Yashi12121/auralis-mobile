import { useState } from "react";
import { GoogleFill, Settings3Line } from "@mingcute/react";
import { showToast, DialogActions, DialogButton } from "@/shared/ui";
import Dialog from "@/shared/ui/Dialog";
import Button from "@/shared/ui/Button";
import TextInput from "@/shared/ui/TextInput";
import { useTranslation } from "@/languages";
import {
  auralisSignInWithOwnGoogle,
  getOwnGoogleClientId,
  setOwnGoogleClientId,
} from "@/mobile/auralisAuth";
import { useAuthStore } from "../store/authStore";

export function ProviderSignInButtons({
  disabled,
  onSignedIn,
}: {
  disabled: boolean;
  onSignedIn: () => void;
}) {
  const { t } = useTranslation();
  const acceptTokens = useAuthStore((state) => state.acceptTokens);
  const [busy, setBusy] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [clientIdInput, setClientIdInput] = useState(() =>
    getOwnGoogleClientId(),
  );

  const runGoogleSignIn = async () => {
    if (busy || disabled) return;
    if (!getOwnGoogleClientId()) {
      setClientIdInput("");
      setConfigOpen(true);
      return;
    }

    setBusy(true);
    try {
      const tokens = await auralisSignInWithOwnGoogle();
      acceptTokens(tokens);
      onSignedIn();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Google sign-in failed";
      if (msg === "GOOGLE_CLIENT_ID_MISSING") {
        setConfigOpen(true);
      } else if (!msg.includes("cancelled")) {
        showToast(msg, "error", { id: "auth-error-toast" });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClientId = (e: React.FormEvent) => {
    e.preventDefault();
    setOwnGoogleClientId(clientIdInput);
    setConfigOpen(false);
    if (clientIdInput.trim()) {
      showToast("Google Client ID saved for Auralis", "success");
      void runGoogleSignIn();
    }
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-[8px]">
        <Button
          type="button"
          variant="secondary"
          disabled={disabled || busy}
          onClick={() => void runGoogleSignIn()}
          className="h-[40px] flex-1 gap-[8px] px-[14px] text-[13px] font-[500]"
        >
          {busy ? (
            <span className="h-[14px] w-[14px] animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : (
            <GoogleFill size={16} />
          )}
          <span>Continue with Google (Auralis)</span>
        </Button>

        <Button
          type="button"
          variant="secondary"
          disabled={disabled || busy}
          onClick={() => {
            setClientIdInput(getOwnGoogleClientId());
            setConfigOpen(true);
          }}
          aria-label="Configure Google OAuth Client ID"
          title="Configure Google OAuth Client ID"
          className="h-[40px] w-[40px] shrink-0 p-0"
        >
          <Settings3Line size={16} />
        </Button>
      </div>

      <div className="my-[14px] flex items-center gap-[10px]">
        <span className="h-px flex-1 bg-border-primary" />
        <span className="text-caption text-text-tertiary">
          {t("login.providers.or")}
        </span>
        <span className="h-px flex-1 bg-border-primary" />
      </div>

      <Dialog
        open={configOpen}
        onOpenChange={(open) => setConfigOpen(open)}
        maxWidth={420}
        zIndex={260}
      >
        <form
          onSubmit={handleSaveClientId}
          className="flex flex-col gap-[12px] px-[20px] pb-[20px]"
        >
          <h2 className="m-0 text-[17px] font-[600] text-text-primary">
            Auralis Google OAuth Setup
          </h2>
          <p className="m-0 text-[12.5px] leading-[1.45] text-text-tertiary">
            ใส่ Google OAuth Client ID ของคุณเอง (Android Client ID สำหรับ
            package <code className="text-text-secondary">com.auralis.mobile</code>)
            เพื่อให้หน้าล็อกอิน Google เป็นชื่อแอป Auralis ของคุณ 100%
          </p>
          <TextInput
            type="text"
            size="sm"
            placeholder="xxxx.apps.googleusercontent.com"
            value={clientIdInput}
            onChange={(e) => setClientIdInput(e.target.value)}
            className="border-0 bg-fill dark:bg-white/[0.05]"
          />
          <DialogActions className="mt-[4px]">
            <DialogButton
              type="button"
              onClick={() => setConfigOpen(false)}
            >
              {t("common.cancel")}
            </DialogButton>
            <DialogButton type="submit" variant="primary">
              Save &amp; Sign in
            </DialogButton>
          </DialogActions>
        </form>
      </Dialog>
    </div>
  );
}
