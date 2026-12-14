import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { pdf } from "../../worker/src/documents/conversion-fixtures";
import { expect, signIn, test } from "./auth.fixture";
import { openFixtureWorker } from "./vault-worker.fixture";

test("an authenticated vault write and browser read use the real worker", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany("Fictional Vault Worker Company");
  const otherCompanyId = await createCompany("Fictional Unrelated Company");
  const user = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const request = await openFixtureWorker(user);
  const documentId = randomUUID();
  const versionId = randomUUID();
  const source = pdf(["Fictional vault worker probe"]);
  const payload = {
    mode: "create",
    documentId,
    versionId,
    title: "Fictional upload",
    folder: "formation",
    workspaceScope: "record",
    privileged: false,
    contentBase64: source.toString("base64"),
  };
  try {
    const unauthenticated = await request(companyId, "upload", payload, false);
    await unauthenticated.body?.cancel();
    expect(unauthenticated.status).toBe(401);
    const foreign = await request(otherCompanyId, "upload", payload);
    await foreign.body?.cancel();
    expect(foreign.status).toBe(403);

    const saved = await request(companyId, "upload", payload);
    expect(saved.status).toBe(200);
    const receipt = z.object({
      company_id: z.literal(companyId),
      document_id: z.literal(documentId),
      document_version_id: z.literal(versionId),
      media_type: z.literal("application/pdf"),
      size_bytes: z.literal(source.byteLength),
    });
    const matches = await saved.json().then(
      (value) => receipt.safeParse(value).success,
      () => false,
    );
    expect(matches).toBe(true);
    await signIn(page, user);
    const expectedDigest = createHash("sha256").update(source).digest("hex");
    const downloaded = await page.evaluate(
      async ({ documentId, versionId, expectedDigest }) => {
        try {
          const response = await fetch("/api/vault/download", {
            method: "POST",
            body: new URLSearchParams({
              documentId,
              versionId,
              workspaceScope: "record",
            }),
            redirect: "error",
          });
          if (
            !response.ok ||
            response.headers.get("Cache-Control") !== "no-store"
          ) {
            await response.body?.cancel();
            return { status: response.status, matches: false };
          }
          const digest = await crypto.subtle.digest(
            "SHA-256",
            await response.arrayBuffer(),
          );
          const hex = Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, "0"),
          ).join("");
          return { status: response.status, matches: hex === expectedDigest };
        } catch {
          return { status: null, matches: false };
        }
      },
      { documentId, versionId, expectedDigest },
    );
    expect(downloaded).toEqual({ status: 200, matches: true });
    expect(
      authEnvironment.query(`
      select count(*) from public.audit_log
      where company_id = '${companyId}' and resource_id = '${documentId}'
        and action = 'vault.document.read' and created_by = '${user.id}'
        and details ->> 'document_version_id' = '${versionId}'
        and details ->> 'purpose' = 'download';
    `),
    ).toBe("1");
  } finally {
    source.fill(0);
  }
});
