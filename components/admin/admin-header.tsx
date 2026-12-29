import { ExternalLink, LogOut } from "lucide-react";

export function AdminHeader() {
  return (
    <header className="bg-foreground text-background">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-0">
        <span className="text-sm font-semibold uppercase tracking-[0.2em] text-primary">
          Admin Portal
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <a
            href="/"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-background/30 px-3 py-1.5 text-sm font-medium text-background/80 transition-colors hover:border-background/60 hover:text-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <ExternalLink size={14} aria-hidden="true" />
            View Website
          </a>
          <form method="POST" action="/auth/logout">
            <button
              type="submit"
              className="inline-flex min-h-11 items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-background/60 transition-colors hover:text-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <LogOut size={14} aria-hidden="true" />
              Logout
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}
