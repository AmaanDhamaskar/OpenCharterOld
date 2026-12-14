"use client";

import {
  Breadcrumb,
  Button,
  CommandPalette,
  WorkspaceLayout,
  type SidebarGroup,
} from "@opencharter/ui";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type MouseEvent, type ReactNode } from "react";
import { signOut } from "../sign-in/actions";

function getBreadcrumb(pathname: string, groups: readonly SidebarGroup[]) {
  const items = groups.flatMap((group) => group.items);
  const current = items.find((item) => item.href === pathname);
  const access = items.find((item) => item.href === "/settings");
  const legal = items.find((item) => item.href === "/legal");
  const vaultParent = items.find(({ href }) =>
    href === "/vault"
      ? pathname.startsWith("/vault/")
      : pathname === `${href}/vault` || pathname.startsWith(`${href}/vault/`),
  );

  if (pathname === "/search") return [{ label: "Search documents" }];

  if (access && pathname.startsWith("/settings/access/")) {
    return [access, { label: "Company access" }];
  }
  if (legal && current?.href === "/legal/privileged") {
    return [legal, { label: current.label }];
  }
  if (vaultParent) {
    return [
      vaultParent,
      { label: vaultParent.href === "/vault" ? "Document" : "Documents" },
    ];
  }
  return [{ label: current?.label ?? "Workspace" }];
}

export function WorkspaceShell({
  company,
  groups,
  canSearch,
  children,
}: {
  company: string;
  groups: readonly SidebarGroup[];
  canSearch: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [agentOpen, setAgentOpen] = useState(false);

  const activeGroups = groups.map((group) => ({
    ...group,
    items: group.items.map((item) => ({
      ...item,
      current: item.href === pathname,
    })),
  }));

  function navigateWorkspaceLink(event: MouseEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(event.target instanceof Element)
    )
      return;

    const link = event.target.closest<HTMLAnchorElement>(
      ".oc-sidebar a[href], .oc-breadcrumb a[href]",
    );
    if (
      !link ||
      (link.target && link.target !== "_self") ||
      link.hasAttribute("download")
    )
      return;

    const href = link.getAttribute("href");
    if (
      !href ||
      !groups.some(({ items }) => items.some((item) => item.href === href))
    )
      return;

    // Handle the navigation after the compact sidebar has closed its drawer.
    event.preventDefault();
    router.push(href);
  }

  const layout = (
    <WorkspaceLayout
      company={company}
      groups={activeGroups}
      toolbar={
        <>
          <Breadcrumb items={getBreadcrumb(pathname, groups)} />
          <div className="ml-auto flex flex-wrap items-center gap-2 max-md:[&_kbd]:hidden">
            {canSearch && pathname !== "/search" && (
              <Link
                href="/search"
                prefetch={false}
                className="oc-button"
                data-variant="quiet"
              >
                Search documents
              </Link>
            )}
            <CommandPalette
              commands={groups.flatMap((group) =>
                group.items.map((item) => ({
                  id: item.href,
                  label: item.label,
                  onSelect: () => router.push(item.href),
                })),
              )}
            />
            <Button
              variant="quiet"
              aria-expanded={agentOpen}
              aria-controls={agentOpen ? "workspace-agent" : undefined}
              onClick={() => setAgentOpen(!agentOpen)}
            >
              Agent
            </Button>
            <form action={signOut}>
              <Button variant="quiet" type="submit">
                Sign out
              </Button>
            </form>
          </div>
        </>
      }
      agent={
        agentOpen ? (
          <section
            id="workspace-agent"
            aria-labelledby="workspace-agent-title"
            className="grid gap-2"
          >
            <h2 id="workspace-agent-title" className="text-xl font-semibold">
              Agent activity
            </h2>
            <p className="text-text-secondary">No activity.</p>
            <Link href="/inbox" className="w-fit text-accent underline">
              Open inbox
            </Link>
          </section>
        ) : undefined
      }
    >
      {children}
    </WorkspaceLayout>
  );

  return (
    <div className="contents" onClick={navigateWorkspaceLink}>
      {layout}
    </div>
  );
}
