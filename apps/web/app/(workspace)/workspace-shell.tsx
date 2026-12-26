"use client";

import {
  Breadcrumb,
  Button,
  CommandPalette,
  WorkspaceLayout,
  type SidebarGroup,
} from "@opencharter/ui";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  isAgentWorkspaceEntry,
  isFinancingQuestionEntry,
} from "../../lib/agent/workspace-path.ts";
import { signOut } from "../sign-in/actions.ts";
import { AssistantDock } from "./assistant-dock";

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
  const searchParams = useSearchParams();
  // The proxy classifies the ordinary server action's POST independently.
  const ordinarySignOut =
    pathname &&
    searchParams &&
    !isFinancingQuestionEntry(pathname) &&
    !isAgentWorkspaceEntry({ pathname, searchParams });
  const router = useRouter();
  const [agentOpen, setAgentOpen] = useState(false);
  const [visible, setVisible] = useState(true);
  const [reload, setReload] = useState(0);
  const agentToggle = useRef<HTMLButtonElement>(null);
  const agentClose = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (agentOpen) agentClose.current?.focus();
  }, [agentOpen]);

  useEffect(() => {
    if (!agentOpen) return;

    function hide() {
      // A restored page must start with the private panel unmounted.
      flushSync(() => setVisible(false));
    }

    function show() {
      if (document.visibilityState === "visible") setVisible(true);
    }

    function visibility() {
      if (document.visibilityState === "hidden") hide();
      else show();
    }

    function restoreHistory() {
      flushSync(() => setReload((value) => value + 1));
    }

    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    window.addEventListener("popstate", restoreHistory);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      window.removeEventListener("popstate", restoreHistory);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [agentOpen]);

  function openAgent() {
    if (agentOpen) {
      agentClose.current?.focus();
      return;
    }
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setVisible(document.visibilityState === "visible");
    setAgentOpen(true);
  }

  function closeAgent() {
    setAgentOpen(false);
    const previous = returnFocus.current;
    returnFocus.current = null;
    if (previous?.isConnected && previous !== document.body) {
      previous.focus();
      if (document.activeElement === previous) return;
    }
    agentToggle.current?.focus();
  }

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
              commands={[
                ...groups.flatMap((group) =>
                  group.items.map((item) => ({
                    id: item.href,
                    label: item.label,
                    onSelect: () => router.push(item.href),
                  })),
                ),
                {
                  id: "assistant",
                  label: "Open assistant",
                  keywords: "agent",
                  onSelect: openAgent,
                  selectAfterClose: true,
                },
              ]}
            />
            <Button
              ref={agentToggle}
              variant="quiet"
              aria-expanded={agentOpen}
              aria-controls={agentOpen ? "workspace-agent" : undefined}
              onClick={agentOpen ? closeAgent : openAgent}
            >
              Agent
            </Button>
            <form
              id="workspace-sign-out"
              action={ordinarySignOut ? signOut : "/api/auth/sign-out"}
              method={ordinarySignOut ? undefined : "post"}
              onSubmit={() => flushSync(() => setAgentOpen(false))}
            >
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
            aria-label="Agent panel"
            className="grid min-w-0 gap-2"
            onKeyDown={(event) => {
              if (
                event.key === "Escape" &&
                !event.defaultPrevented &&
                event.target instanceof Node &&
                event.currentTarget.contains(event.target)
              ) {
                event.preventDefault();
                closeAgent();
              }
            }}
          >
            <Button
              ref={agentClose}
              variant="quiet"
              className="justify-self-end motion-reduce:transition-none"
              onClick={closeAgent}
            >
              Close assistant
            </Button>
            {visible && (
              <Suspense
                fallback={<p role="status">Checking assistant access…</p>}
              >
                <AssistantDock pathname={pathname} reload={reload} />
              </Suspense>
            )}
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
