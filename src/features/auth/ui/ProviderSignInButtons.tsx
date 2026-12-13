import { useState } from "react";
import { DiscordFill, GoogleFill } from "@mingcute/react";
import { showToast, DialogActions, DialogButton } from "@/shared/ui";
import Dialog from "@/shared/ui/Dialog";
import Button from "@/shared/ui/Button";
import TextInput from "@/shared/ui/TextInput";
import { useTranslation } from "@/languages";
import {
  auralisSignInWithOwnProvider,
  getOwnAuthServerUrl,
  getOwnDiscordClientId,
  getOwnGoogleClientId,
  setOwnAuthServerUrl,
  setOwnDiscordClientId,
  setOwnGoogleClientId,
  type OwnProvider,
} from "@/mobile/auralisAuth";
import { useAuthStore } from "../store/authStore";

const PROVIDERS: {
  id: OwnProvider;
  label: string;
  Icon: typeof GoogleFill;
}[] = [
  { id: "google", label: "Google", Icon: GoogleFill },
  { id: "discord", label: "Discord", Icon: DiscordFill },
];

export function ProviderSignInButtons({
  disabled,
  onSignedIn,
}: {
  disabled: boolean;
  onSignedIn: () => void;
}) {
  const { t } = useTranslation();
  const acceptTokens = useAuthStore((state) => state.acceptTokens);
  const [waitingFor, setWaitingFor] = useState<OwnProvider | null>(null);
  const [setupProvider, setSetupProvider] = useState<OwnProvider | null>(null);
  const [authServerInput, setAuthServerInput] = useState("");
  const [googleIdInput, setGoogleIdInput] = useState("");
  const [discordIdInput, setDiscordIdInput] = useState("");

  const openSetup = (provider: OwnProvider) => {
    setAuthServerInput(getOwnAuthServerUrl());
    setGoogleIdInput(getOwnGoogleClientId());
    setDiscordIdInput(getOwnDiscordClientId());
    setSetupProvider(provider);
  };

  const startProvider = async (provider: OwnProvider) => {
    if (disabled || waitingFor) return;

    const hasServer = Boolean(getOwnAuthServerUrl());
    const hasClientId =
      provider === "google"
        ? Boolean(getOwnGoogleClientId())
        : Boolean(getOwnDiscordClientId());

    if (!hasServer && !hasClientId) {
      openSetup(provider);
      return;
    }

    setWaitingFor(provider);
    try {
      const tokens = await auralisSignInWithOwnProvider(provider);
      acceptTokens(tokens);
      onSignedIn();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Sign-in failed";
      if (msg.startsWith("OAUTH_NOT_CONFIGURED:")) {
        openSetup(provider);
      } else if (!msg.toLowerCase().includes("cancelled")) {
        showToast(msg, "error", { id: "auth-error-toast" });
      }
    } finally {
      setWaitingFor(null);
    }
  };

  const saveSetup = (e: React.FormEvent) => {
    e.preventDefault();
    const target = setupProvider;
    setOwnAuthServerUrl(authServerInput);
    setOwnGoogleClientId(googleIdInput);
    setOwnDiscordClientId(discordIdInput);
    setSetupProvider(null);

    if (
      target &&
      (authServerInput.trim() ||
        (target === "google" && googleIdInput.trim()) ||
        (target === "discord" && discordIdInput.trim()))
    ) {
      void startProvider(target);
    }
  };

  const locked = disabled || waitingFor !== null;

  return (
    <div className="flex flex-col">
      <div className="grid grid-cols-2 gap-[8px]">
        {PROVIDERS.map(({ id, label, Icon }) => (
          <Button
            key={id}
            type="button"
            variant="secondary"
            disabled={locked}
            onClick={() => void startProvider(id)}
            className="h-[38px] w-full gap-[8px] px-[12px] text-[13px] transition-colors duration-300"
          >
            {waitingFor === id ? (
              <span className="h-[14px] w-[14px] animate-spin rounded-full border-2 border-current border-t-transparent" />
            ) : (
              <Icon size={16} />
            )}
            <span>{label}</span>
          </Button>
        ))}
      </div>

      <div className="my-[14px] flex items-center gap-[10px]">
        <span className="h-px flex-1 bg-border-primary" />
        <span className="text-caption text-text-tertiary">
          {t("login.providers.or")}
        </span>
        <span className="h-px flex-1 bg-border-primary" />
      </div>

      <Dialog
        open={setupProvider !== null}
        onOpenChange={(open) => {
          if (!open) setSetupProvider(null);
        }}
        maxWidth={430}
        zIndex={260}
      >
        <form
          onSubmit={saveSetup}
          className="flex flex-col gap-[12px] px-[20px] pb-[20px]"
        >
          <h2 className="m-0 text-[17px] font-[600] text-text-primary">
            ตั้งค่า Auralis OAuth ({setupProvider === "discord" ? "Discord" : "Google"})
          </h2>
          <p className="m-0 text-[12.5px] leading-[1.45] text-text-tertiary">
            ใส่ URL ของ <b>Auralis Rust Auth Server</b> ของคุณเอง (แนะนำ — รองรับทั้ง Google &amp; Discord เหมือน Liner) หรือใส่ Client ID โดยตรงก็ได้ครับ
          </p>

          <label className="flex flex-col gap-[5px]">
            <span className="text-caption font-[500] text-text-secondary">
              Auralis Rust Auth Server URL (Optional)
            </span>
            <TextInput
              type="url"
              size="sm"
              placeholder="https://auth.yourdomain.com"
              value={authServerInput}
              onChange={(e) => setAuthServerInput(e.target.value)}
              className="border-0 bg-fill dark:bg-white/[0.05]"
            />
          </label>

          {setupProvider === "google" ? (
            <label className="flex flex-col gap-[5px]">
              <span className="text-caption font-[500] text-text-secondary">
                Google Android OAuth Client ID (Direct PKCE)
              </span>
              <TextInput
                type="text"
                size="sm"
                placeholder="xxxx.apps.googleusercontent.com"
                value={googleIdInput}
                onChange={(e) => setGoogleIdInput(e.target.value)}
                className="border-0 bg-fill dark:bg-white/[0.05]"
              />
            </label>
          ) : (
            <label className="flex flex-col gap-[5px]">
              <span className="text-caption font-[500] text-text-secondary">
                Discord OAuth2 Client ID (Direct PKCE)
              </span>
              <TextInput
                type="text"
                size="sm"
                placeholder="123456789012345678"
                value={discordIdInput}
                onChange={(e) => setDiscordIdInput(e.target.value)}
                className="border-0 bg-fill dark:bg-white/[0.05]"
              />
            </label>
          )}

          <DialogActions className="mt-[4px]">
            <DialogButton
              type="button"
              onClick={() => setSetupProvider(null)}
            >
              {t("common.cancel")}
            </DialogButton>
            <DialogButton type="submit" variant="primary">
              Save &amp; Continue
            </DialogButton>
          </DialogActions>
        </form>
      </Dialog>
    </div>
  );
}
