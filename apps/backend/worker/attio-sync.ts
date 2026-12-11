import type { DealRecord } from "@cadence/core";

const ATTIO_API_BASE = "https://api.attio.com/v2";

async function fetchAttioWithRetry(
  path: string,
  token: string,
  init: RequestInit = {},
  attempt = 0
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${ATTIO_API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });

    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const retryAfter = Number(res.headers.get("retry-after") || "1");
      const delayMs = Math.min(4000, retryAfter * 1000 + attempt * 400);
      await new Promise((r) => setTimeout(r, delayMs));
      return fetchAttioWithRetry(path, token, init, attempt + 1);
    }

    return res;
  } finally {
    clearTimeout(timeout);
  }
}

function readFirstValue(values: Record<string, unknown[]>, keys: string[]): Record<string, unknown> | null {
  for (const key of keys) {
    const arr = values[key];
    if (Array.isArray(arr) && arr.length > 0 && typeof arr[0] === "object" && arr[0] !== null) {
      return arr[0] as Record<string, unknown>;
    }
  }
  return null;
}

export async function verifyAttioWorkspaceToken(
  token: string
): Promise<{ workspaceId?: string; workspaceSlug?: string } | null> {
  try {
    const res = await fetchAttioWithRetry("/self", token, { method: "GET" });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      workspace_id?: string;
      workspace_slug?: string;
      workspace?: { id?: string; slug?: string };
    };
    return {
      workspaceId: json.workspace_id ?? json.workspace?.id,
      workspaceSlug: json.workspace_slug ?? json.workspace?.slug,
    };
  } catch {
    return null;
  }
}

export async function fetchAttioDeals(token: string, maxPages = 10): Promise<DealRecord[]> {
  const deals: DealRecord[] = [];
  let offset = 0;
  const limit = 100;

  for (let page = 0; page < maxPages; page++) {
    const res = await fetchAttioWithRetry("/objects/deals/records/query", token, {
      method: "POST",
      body: JSON.stringify({ limit, offset }),
    });
    if (!res.ok) {
      throw new Error(`Attio deals query failed (${res.status})`);
    }
    const json = (await res.json()) as { data?: Array<{ id?: { record_id?: string }; values?: Record<string, unknown[]> }> };
    const rows = json.data ?? [];
    if (rows.length === 0) break;

    for (const row of rows) {
      const recordId = row.id?.record_id;
      const values = row.values ?? {};
      if (!recordId) continue;

      const nameVal = readFirstValue(values, ["name", "deal_name"]);
      const valueVal = readFirstValue(values, ["value", "amount", "deal_value"]);
      const stageVal = readFirstValue(values, ["stage", "status"]);
      const closeDateVal = readFirstValue(values, ["close_date", "expected_close_date"]);
      const ownerVal = readFirstValue(values, ["owner", "deal_owner"]);
      const companyVal = readFirstValue(values, ["associated_company", "company"]);

      const dealName = String(nameVal?.value ?? "Untitled Deal");
      const amount = Number(valueVal?.currency_value ?? valueVal?.value ?? 0) || 0;
      const currency = String(valueVal?.currency_code ?? "USD");
      const stage = String(
        (stageVal?.status as Record<string, unknown> | undefined)?.title ??
          (stageVal?.option as Record<string, unknown> | undefined)?.title ??
          stageVal?.value ??
          "Discovery"
      );
      const rawCloseDate = String(closeDateVal?.value ?? "").slice(0, 10);
      const fallbackDate = new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10);
      const closeDate = /^\d{4}-\d{2}-\d{2}$/.test(rawCloseDate) ? rawCloseDate : fallbackDate;

      const ownerId = String(ownerVal?.referenced_actor_id ?? "unassigned");
      const ownerName = String(ownerVal?.full_name ?? ownerVal?.name ?? "Workspace Owner");
      const companyName = String(companyVal?.target_record_name ?? "");

      deals.push({
        id: recordId,
        attioDealId: recordId,
        dealName,
        companyName,
        ownerId,
        ownerName,
        stage,
        amount,
        currency,
        closeDate,
        initialCloseDate: closeDate,
        slipCount: 0,
        daysInStage: 1,
        contactCount: Array.isArray(values.associated_people) ? values.associated_people.length : 1,
        lastActivityAt: new Date().toISOString(),
        nextStep: "",
        nextStepDueAt: null,
        forecastCategory: "pipeline",
        managerCategory: null,
        scorecard: {},
        notesExcerpt: "",
      });
    }

    if (rows.length < limit) break;
    offset += limit;
  }

  return deals;
}
