import { Link, useNavigate, useLocation } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { setVoice, useVoice } from "@/lib/voice/store";
import { PERSONAS, setPersona, usePersona } from "@/lib/workspace/api";

export function Avatar({
  initials,
  size = "md",
  tone = "ink",
}: {
  initials: string;
  size?: "sm" | "md" | "lg";
  tone?: "ink" | "accent" | "muted";
}) {
  const s =
    size === "lg"
      ? "h-14 w-14 text-base"
      : size === "sm"
        ? "h-7 w-7 text-[11px]"
        : "h-10 w-10 text-sm";
  const t =
    tone === "accent"
      ? "bg-primary text-primary-foreground"
      : tone === "muted"
        ? "bg-muted text-muted-foreground"
        : "bg-foreground text-background";
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${s} ${t}`}
    >
      {initials}
    </span>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  usePersona();
  const voice = useVoice();
  const pathname = useLocation({ select: (location) => location.pathname });
  const employeeMode =
    pathname.startsWith("/my-work") || (pathname === "/enrique" && voice.mode === "employee");
  const active = employeeMode ? "employee" : "manager";
  const profile = voice.profiles[voice.activeEmployeeId];
  const me =
    employeeMode && profile
      ? {
          name: profile.name,
          initials: profile.name
            .split(/\s+/)
            .map((n) => n[0])
            .slice(0, 2)
            .join(""),
        }
      : PERSONAS[active];
  useEffect(() => {
    setPersona(active);
    setVoice({ mode: employeeMode ? "employee" : "staff" });
  }, [active, employeeMode]);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const link = "h-auto whitespace-normal rounded-lg px-3 py-2 text-left text-sm";
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-header-border bg-header text-header-foreground">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-4 sm:px-6">
          <Link to="/" className="font-display text-xl font-semibold">
            ConnectiNTT
          </Link>
          <nav
            className="order-3 flex w-full flex-wrap gap-1 rounded-xl bg-header-muted p-1 lg:order-none lg:w-auto"
            aria-label="Main"
          >
            <Button
              asChild
              variant="ghost"
              className={`${link} ${!employeeMode ? "bg-card text-foreground hover:bg-card hover:text-foreground" : "text-header-foreground/80 hover:bg-header-muted hover:text-header-foreground"}`}
            >
              <Link to="/" aria-current={!employeeMode ? "page" : undefined}>
                Staff / PM · Projects & Validation
              </Link>
            </Button>
            <Button
              asChild
              variant="ghost"
              className={`${link} ${employeeMode ? "bg-card text-foreground hover:bg-card hover:text-foreground" : "text-header-foreground/80 hover:bg-header-muted hover:text-header-foreground"}`}
            >
              <Link to="/my-work" aria-current={employeeMode ? "page" : undefined}>
                Employee · My Work & Voice Profile
              </Link>
            </Button>
          </nav>
          <div className="relative ml-auto">
            <Button
              variant="ghost"
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 hover:bg-header-muted hover:text-header-foreground"
              aria-expanded={open}
            >
              <Avatar initials={me.initials} size="sm" tone="accent" />
              <span className="text-sm">{me.name}</span>
            </Button>
            {open && (
              <div className="absolute right-0 z-20 mt-2 w-64 rounded-xl border border-border bg-card p-2 text-foreground shadow-lg">
                <p className="px-2 pb-2 pt-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Demo switch · view as
                </p>
                {(["manager", "employee"] as const).map((p) => (
                  <Button
                    variant="ghost"
                    key={p}
                    type="button"
                    onClick={() => {
                      setPersona(p);
                      setVoice({
                        mode: p === "manager" ? "staff" : "employee",
                        ...(p === "employee" ? { activeEmployeeId: PERSONAS.employee.id } : {}),
                      });
                      setOpen(false);
                      navigate({ to: p === "manager" ? "/" : "/my-work" });
                    }}
                    className={`flex h-auto w-full justify-start items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted ${active === p ? "bg-muted" : ""}`}
                  >
                    <Avatar
                      initials={PERSONAS[p].initials}
                      size="sm"
                      tone={active === p ? "accent" : "muted"}
                    />
                    <span>
                      <span className="block">{PERSONAS[p].name}</span>
                      <span className="text-xs text-muted-foreground">{PERSONAS[p].title}</span>
                    </span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">{children}</main>
    </div>
  );
}

export function Loading() {
  return <p className="text-sm text-muted-foreground">Loading…</p>;
}
export const btn =
  "inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium transition-all focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50";
export const btnPrimary = `${btn} bg-primary text-primary-foreground hover:bg-primary/90`;
export const btnGhost = `${btn} border border-border bg-card hover:bg-muted`;
export const input =
  "w-full rounded-lg border border-input bg-card px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";
