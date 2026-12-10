import React, { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { Camera, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentFirstName: string;
  currentLastName: string;
}

type Phase = "idle" | "scanning" | "saving" | "done";

const FAILURES: Record<string, string> = {
  unreadable: "We couldn't read the name on that photo. Retake it in good light with the whole ID in frame.",
  document_not_accepted:
    "That document isn't accepted. Use a US driver's license, US state ID, US military ID or US passport.",
  first_name_mismatch: "That first name isn't on your ID. Use your legal first or middle name.",
  last_name_mismatch: "That last name doesn't match the last name on your ID.",
};

const MAX_EDGE = 1800;

/** Downscale in memory to a JPEG data URL. Nothing is written to disk or uploaded to storage. */
async function toJpegDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("unreadable image"));
      el.src = url;
    });
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const clean = (value: string) => value.trim().replace(/\s+/g, " ");

const PhotoIdNameDialog: React.FC<Props> = ({ open, onOpenChange, currentFirstName, currentLastName }) => {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setFirstName(currentFirstName || "");
      setLastName(currentLastName || "");
    } else {
      // Drop the photo from memory as soon as the dialog closes.
      setImage(null);
      setPhase("idle");
      setError(null);
    }
  }, [open, currentFirstName, currentLastName]);

  const busy = phase === "scanning" || phase === "saving";

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    try {
      setImage(await toJpegDataUrl(file));
    } catch {
      setImage(null);
      setError("That photo couldn't be opened. Please take or choose another one.");
    }
  };

  const handleVerify = async () => {
    const first = clean(firstName);
    const last = clean(lastName);
    if (!first || !last || !image) return;
    setError(null);
    setPhase("scanning");
    console.log("[PHOTO_ID_NAME_CHANGE] BEGIN");
    try {
      const { data, error: fnError } = await supabase.functions.invoke("validate-id-name", {
        body: { first_name: first, last_name: last, image },
      });
      // The photo has been analyzed; release it whatever the outcome.
      setImage(null);

      if (fnError || !data) throw new Error("request_failed");
      if (!data.verified) {
        console.log("[PHOTO_ID_NAME_CHANGE] END", { result: data.code });
        setError(FAILURES[data.code] ?? "We couldn't verify that name against your ID.");
        setPhase("idle");
        return;
      }

      setPhase("saving");
      const fullName = `${first} ${last}`;
      const { error: authError } = await supabase.auth.updateUser({
        data: {
          first_name: first,
          last_name: last,
          full_name: fullName,
          display_name: fullName,
          name_verified_at: new Date().toISOString(),
          pii_synced_at: new Date().toISOString(),
        },
      });
      if (authError) throw new Error("save_failed");

      // Keep the on-device copy in step; a device without one is not an error.
      try {
        const { value } = await SecureStoragePlugin.get({ key: "user_pii_profile" });
        if (value) {
          await SecureStoragePlugin.set({
            key: "user_pii_profile",
            value: JSON.stringify({ ...JSON.parse(value), first_name: first, last_name: last }),
          });
        }
      } catch {
        /* no on-device profile yet */
      }

      window.dispatchEvent(
        new CustomEvent("idia-profile-sync", {
          detail: { profile: { first_name: first, last_name: last, display_name: fullName } },
        }),
      );
      console.log("[PHOTO_ID_NAME_CHANGE] END", { result: "verified" });
      setPhase("done");
    } catch {
      console.log("[PHOTO_ID_NAME_CHANGE] END", { result: "error" });
      setImage(null);
      setError("Something went wrong and your name was not changed. Please try again.");
      setPhase("idle");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Change name with photo ID</DialogTitle>
          <DialogDescription>
            Choose the name you go by. It must use your legal first or middle name and your legal last name.
          </DialogDescription>
        </DialogHeader>

        {phase === "done" ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <CheckCircle2 className="h-10 w-10 text-primary" />
            <p className="text-sm font-medium">Name verified</p>
            <p className="text-sm text-muted-foreground">
              You now appear as {clean(firstName)} {clean(lastName)}.
            </p>
            <Button className="w-full" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="id_first_name" className="text-xs">
                  First name
                </Label>
                <Input
                  id="id_first_name"
                  className="h-9"
                  value={firstName}
                  maxLength={60}
                  disabled={busy}
                  onChange={(e) => setFirstName(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="id_last_name" className="text-xs">
                  Last name
                </Label>
                <Input
                  id="id_last_name"
                  className="h-9"
                  value={lastName}
                  maxLength={60}
                  disabled={busy}
                  onChange={(e) => setLastName(e.target.value)}
                />
              </div>
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              aria-label="Photo of your ID"
              onChange={handleFile}
            />
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <Camera className="mr-2 h-4 w-4" />
              {image ? "Retake ID photo" : "Take photo of ID"}
            </Button>
            {image && (
              <img src={image} alt="Your ID photo" className="max-h-36 w-full rounded-md border object-contain" />
            )}
            <p className="text-xs text-muted-foreground">
              Accepted: US driver's license, US state ID, US military ID, or US passport.
            </p>

            <div className="flex items-start gap-2 rounded-md bg-muted p-2 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span>Your ID photo is only analyzed to confirm your name. It is never saved.</span>
            </div>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}

            <Button
              className="w-full"
              disabled={busy || !image || !clean(firstName) || !clean(lastName)}
              onClick={handleVerify}
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {phase === "scanning" ? "Checking your ID…" : phase === "saving" ? "Saving your name…" : "Verify and save"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default PhotoIdNameDialog;
