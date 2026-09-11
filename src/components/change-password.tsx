"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ShieldCheck, Loader2, LogOut } from "lucide-react";
import { toast } from "sonner";

export function ChangePassword() {
  const [cur, setCur] = useState("");
  const [nw, setNw] = useState("");
  const [cf, setCf] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (nw.length < 8) return toast.error("New password must be at least 8 characters.");
    if (nw !== cf) return toast.error("The new passwords don't match.");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: cur, newPassword: nw }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Couldn't change the password.");
      toast.success("Password updated — use it next time you sign in.");
      setCur("");
      setNw("");
      setCf("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't change the password.");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.location.href = "/login";
  };

  const type = show ? "text" : "password";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-5 w-5" />
          Security
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div>
          <p className="mb-3 text-sm font-medium">Change password</p>
          <form onSubmit={submit} className="max-w-sm space-y-3">
            <Field label="Current password" type={type} value={cur} onChange={setCur} autoComplete="current-password" />
            <Field label="New password" type={type} value={nw} onChange={setNw} autoComplete="new-password" />
            <Field label="Confirm new password" type={type} value={cf} onChange={setCf} autoComplete="new-password" />
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="accent-primary" />
              Show passwords
            </label>
            <Button type="submit" disabled={busy || !cur || !nw || !cf} className="w-full sm:w-auto">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Update password"}
            </Button>
          </form>
          <p className="mt-3 max-w-sm text-xs text-muted-foreground">
            Requires your current password. Stored as a hash on your local backend, so it changes
            instantly with no redeploy. At least 8 characters.
          </p>
        </div>

        <div className="border-t border-border pt-4">
          <Button variant="outline" size="sm" onClick={signOut} className="gap-2">
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  type,
  value,
  onChange,
  autoComplete,
}: {
  label: string;
  type: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      <input
        type={type}
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground backdrop-blur-md focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/30"
      />
    </label>
  );
}
