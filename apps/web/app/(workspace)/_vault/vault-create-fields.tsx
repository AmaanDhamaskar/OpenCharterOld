"use client";

import type { WorkspaceScope } from "@opencharter/core";
import { Checkbox, Input } from "@opencharter/ui";
import { useId, useState, type Ref } from "react";
import { vaultFolderSchema } from "../../../lib/vault/browse-inputs";
import type { VaultFolder } from "../../../lib/vault/paths";
import { workspacePages } from "../../../lib/workspace/routes";
import { folderLabels } from "./vault-metadata";

export type VaultDestination = {
  scope: WorkspaceScope;
  canMarkPrivileged: boolean;
};

export function VaultCreateFields({
  destinations,
  defaultScope,
  folder,
  locked,
  titleRef,
  errorField,
  errorId,
}: {
  destinations: VaultDestination[];
  defaultScope: WorkspaceScope;
  folder?: VaultFolder;
  locked: boolean;
  titleRef: Ref<HTMLInputElement>;
  errorField?: string;
  errorId: string;
}) {
  const id = useId();
  const [scope, setScope] = useState<WorkspaceScope>(defaultScope);
  const [privileged, setPrivileged] = useState(false);
  const canMarkPrivileged = destinations.some(
    (entry) => entry.scope === scope && entry.canMarkPrivileged,
  );

  return (
    <>
      <label className="oc-stack">
        Title
        <Input
          ref={titleRef}
          name="title"
          maxLength={510}
          aria-required="true"
          aria-invalid={errorField === "title" || undefined}
          aria-describedby={errorField === "title" ? errorId : undefined}
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="oc-stack">
          Workspace
          <select
            className="oc-field"
            name="workspace"
            value={scope}
            onChange={(event) => {
              const next = destinations.find(
                (entry) => entry.scope === event.target.value,
              );
              if (!next) return;
              setScope(next.scope);
              setPrivileged(false);
            }}
          >
            {destinations.map((entry) => (
              <option key={entry.scope} value={entry.scope}>
                {workspacePages[entry.scope].label}
              </option>
            ))}
          </select>
        </label>
        <label className="oc-stack">
          Folder
          <select
            className="oc-field"
            name="folder"
            defaultValue={folder ?? ""}
            aria-required="true"
            aria-invalid={errorField === "folder" || undefined}
            aria-describedby={errorField === "folder" ? errorId : undefined}
          >
            <option value="" disabled>
              Choose a folder
            </option>
            {vaultFolderSchema.options.map((folder) => (
              <option key={folder} value={folder}>
                {folderLabels[folder]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {canMarkPrivileged && (
        <div className="grid gap-2">
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-privileged`}
              name="privileged"
              checked={privileged}
              disabled={locked}
              onCheckedChange={(value) => setPrivileged(value === true)}
              aria-describedby={`${id}-privilege-hint`}
            />
            <label htmlFor={`${id}-privileged`}>Privileged</label>
          </div>
          <p id={`${id}-privilege-hint`}>
            Limit visibility to counsel and admins with Legal access.
          </p>
        </div>
      )}
    </>
  );
}
